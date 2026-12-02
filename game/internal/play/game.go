// Package play is the game's rules: picking, reading, buzzing, answering, judging, and rounds.
// It is pure: no sockets, database, or wall clock. Each input takes the current time and
// returns Effects (messages to broadcast, records to write); the caller owns I/O and fires
// Timeout at Deadline(). Rules: docs/product-docs/features/gameplay/.
package play

import (
	"errors"
	"sort"
	"strings"
	"time"

	"schmegettes/game/internal/contracts"
	"schmegettes/game/internal/judge"
)

// Timings from the gameplay interaction design. BuzzWindow and AnswerWindow are the Standard
// pace; a game's own come from its timer option (Windows).
const (
	Lockout      = 250 * time.Millisecond
	BuzzWindow   = 9 * time.Second
	AnswerWindow = 9 * time.Second
	// AnswerGrace lets the final transcript arrive after the phone stops listening.
	AnswerGrace  = 1500 * time.Millisecond
	ClueEndPause = 6 * time.Second
	Interstitial = 3 * time.Second
	// PickReveal is the picked cell's blink (0.6 s), the category card growing (0.6 s) and
	// holding still (1.05 s, so the room can read it) before a clue is read; PickBlink is
	// the blink alone, before a Daily Double's reveal. Buzzing never opens before the
	// reveal ends.
	PickReveal = 2250 * time.Millisecond
	PickBlink  = 600 * time.Millisecond
	// ResponseTail is how long the correct response stays up after the host device has
	// read it. ClueEndPause is the cap when it never reports.
	ResponseTail  = 1 * time.Second
	MaxReading    = 14 * time.Second
	ProgressEvery = 250 * time.Millisecond
	// ControlGrace is how long a disconnected controller keeps control on the board.
	ControlGrace = 10 * time.Second
	// The answer's two stages: up to AnswerBegin to start speaking, counted from when the
	// player's microphone is listening (ListenWait at most after the buzz), then up to
	// AnswerFinish after their first word. AnswerGrace is added to each stage's deadline.
	ListenWait   = 2 * time.Second
	AnswerBegin  = 6 * time.Second
	AnswerFinish = 6 * time.Second
)

// Windows is a timer pace's buzz window (each reopen too) and answer time: the lobby's
// Timers option. An unknown or empty pace is Standard.
func Windows(pace contracts.TimerPace) (buzz, answer time.Duration) {
	switch pace {
	case contracts.TimerPaceRelaxed:
		return 15 * time.Second, 12 * time.Second
	case contracts.TimerPaceFast:
		return 5 * time.Second, 7 * time.Second
	}
	return BuzzWindow, AnswerWindow
}

// DDBuzzWindow is a Daily Double's buzz window: twice the game's, so the picker has time to
// think (wagers interaction design, "Timing").
func DDBuzzWindow(buzz time.Duration) time.Duration { return 2 * buzz }

// ReadingTime estimates how long text-to-speech takes: about 2.5 words a second plus a
// second, at most MaxReading. Buzzing opens then if the host device never reports.
func ReadingTime(text string) time.Duration {
	words := len(strings.Fields(text))
	d := time.Second + time.Duration(float64(words)/2.5*float64(time.Second))
	return min(d, MaxReading)
}

// Clue is one board clue, with the text and response only the TV may see.
type Clue struct {
	ID       string
	Round    contracts.Round
	Col, Row int
	Category string
	Value    int
	Text     string
	Response string
	State    contracts.ClueState
	// DailyDouble marks the picker-only, wagered clues (Single and Double rounds).
	DailyDouble bool
}

// Player is a contestant (a playing host included), in join order.
type Player struct {
	UserID string
	Name   string
}

// Setup builds a game: fresh after start_game, or recovered from Postgres after a restart.
type Setup struct {
	RoomID string
	GameID string
	HostID string
	// StartedAt is when the game started (games.started_at), for the final scoreboard.
	StartedAt time.Time
	Players   []Player
	Board     []Clue
	// Recovery: scores so far, who last answered correctly (control), and who already
	// tried the active clue. Empty for a fresh game.
	Scores        map[string]int
	LastCorrect   string
	ActiveClueID  string
	AttemptedByID map[string]bool

	// Final is the Final Schmegettes clue. Nil means the game ends after Double.
	Final *Clue
	// The game's options (lobby): its timer pace ("" is Standard), and NoDouble when
	// Double Schmegettes is off, so Final follows the Single board.
	Pace     contracts.TimerPace
	NoDouble bool
	// QuickPicks: a spoken pick of just a category picks the lowest clue left in it. Spoken
	// picks are matched on the phone, so the game only tells its players (room_snapshot).
	QuickPicks bool
	// Recovery of wagers: the active Daily Double's wager, if locked; Final wagers and
	// submitted answers (from the wagers table); and the score change of each Final answer
	// already revealed (answers rows on the Final clue).
	DDWager      *int
	FinalWagers  map[string]int
	FinalAnswers map[string]string
	FinalDeltas  map[string]int

	NextSeq func() int
	NewID   func() string
	// Pick returns a number in [0, n) for the opening controller.
	Pick func(n int) int
}

// Record is a write the caller must make, in order.
type Record struct {
	Kind     RecordKind
	ClueID   string
	AnswerID string
	UserID   string
	Answer   string
	Verdict  contracts.Verdict
	Delta    int
	State    contracts.ClueState    // FinishClue
	Source   contracts.AnswerSource // RecordAnswer
	Amount   int                    // RecordWager
	// Rule is the judging rule that decided the verdict (RecordAnswer; UpdateVerdict, for the log).
	Rule contracts.MatchRule
	// Heard is every transcript, most likely first (RecordAnswer).
	Heard []string
	// JudgeVerdict is the judge's own verdict, before any override (UpdateVerdict, for the log).
	JudgeVerdict contracts.Verdict
	// MatchedIndex is which transcript in Heard decided the verdict (RecordAnswer, for the log).
	MatchedIndex int
}

// RecordKind names a write.
type RecordKind int

// Writes, matching the Postgres functions in realtime-game-server.md ("Recording").
const (
	RevealClue RecordKind = iota
	RecordAnswer
	FinishClue
	EndGame
	RecordWager
	SubmitFinalAnswer
	// UpdateVerdict is a host override (override.go).
	UpdateVerdict
)

// Broadcast is one message for every socket. Host, when set, is the same message with the
// TV-only fields (clue text, correct response) filled in, for the host's sockets. Private,
// when set, holds the same message with one user's own secrets (their Final wager or
// answer) for that user's sockets. It never has an entry for the host user: the host
// device is on the TV. Every copy shares one seq.
type Broadcast struct {
	All     any
	Host    any
	Private map[string]any
}

// Effects is what an input caused.
type Effects struct {
	Broadcasts []Broadcast
	Records    []Record
}

func (e *Effects) send(all any) { e.Broadcasts = append(e.Broadcasts, Broadcast{All: all}) }
func (e *Effects) sendSplit(all, host any) {
	e.Broadcasts = append(e.Broadcasts, Broadcast{All: all, Host: host})
}
func (e *Effects) record(r Record) { e.Records = append(e.Records, r) }

// Reject is an intent the rules refuse; the caller sends it back as an error message.
type Reject struct{ Code contracts.ErrorCode }

func (r *Reject) Error() string { return string(r.Code) }

func reject(code contracts.ErrorCode) error { return &Reject{Code: code} }

// ErrIgnored is a valid but late or duplicate intent (a second pick, a buzz while someone
// answers). The caller does nothing.
var ErrIgnored = errors.New("ignored")

type step int

const (
	stepNone step = iota
	stepReading
	stepBuzzing
	stepAnswering
	stepClueEnd
	stepInterstitial
	// Wagers (wager.go)
	stepDDWager
	stepDDShown
	stepFinalCategory
	stepFinalWager
	stepFinalReading
	stepFinalAnswer
	stepFinalReveal
	stepFinalEnd
)

// Game is one game's state.
type Game struct {
	s Setup
	// The game's buzz window and answer time (Setup.Pace).
	buzzWindow, answerWindow time.Duration
	round                    contracts.Round
	phase                    contracts.GamePhase
	step                     step
	clues                    map[string]*Clue
	order                    []string // clue ids in board order
	scores                   map[string]int
	control                  string

	active    *Clue
	attempted map[string]bool
	answering string
	lockouts  map[string]time.Time
	lastProg  time.Time
	// The answering player's stage (begin or finish, empty when nobody answers), whether
	// their device has said it's listening, the begin stage's latest deadline, and their
	// latest interim transcript, judged if the finish stage runs out.
	answerStage  contracts.AnswerStage
	listened     bool
	answerCap    time.Time
	lastProgText string

	deadline time.Time
	// revealUntil is when the pick reveal ends; buzzing waits for it. sendReveal puts it on
	// the next phase_changed only (the pick's), so a re-read never replays the reveal.
	revealUntil time.Time
	sendReveal  bool
	// handoffAt is when control passes from a disconnected controller (board only).
	handoffAt time.Time
	paused    bool
	// soundOff: the host device reported it has no sound (HostSound). The game is paused
	// while the host has no socket or no sound; pausedAt is when the current pause began.
	soundOff bool
	pausedAt time.Time
	online   map[string]int // user -> open sockets
	over     bool
	// remaining is the time left on a wager-flow step when the host device left.
	remaining time.Duration

	// Daily Double: the active clue's wager range and the picker's wager.
	ddMax    int
	ddWager  int
	ddLocked bool

	// Final Schmegettes (wager.go).
	final         *Clue
	finalShown    bool // the clue text may reach the TV
	phaseStart    time.Time
	preFinal      map[string]int
	finalists     []string
	isFinal       map[string]bool
	finalWagers   map[string]int
	finalLocked   map[string]bool
	drafts        map[string]string
	finalAnswers  map[string]string
	submitted     map[string]bool
	revealOrder   []string
	revealIdx     int
	finalRevealed map[string]bool
	finalSkipped  bool

	// Overrides (override.go): the judged answers that may still be overridden (the clue just
	// played, or the finalist being revealed), who had control when the clue was picked, and
	// the host's open review with the time the step had left.
	clueAnswers   []*judged
	controlAtPick string
	reviewing     bool
	reviewLeft    time.Duration
}

// New builds a game. It starts paused until the host device connects (Connect).
func New(s Setup) *Game {
	g := &Game{
		s:         s,
		clues:     map[string]*Clue{},
		scores:    map[string]int{},
		attempted: map[string]bool{},
		lockouts:  map[string]time.Time{},
		online:    map[string]int{},
		paused:    true,

		preFinal:      map[string]int{},
		isFinal:       map[string]bool{},
		finalWagers:   map[string]int{},
		finalLocked:   map[string]bool{},
		drafts:        map[string]string{},
		finalAnswers:  map[string]string{},
		submitted:     map[string]bool{},
		finalRevealed: map[string]bool{},
	}
	g.buzzWindow, g.answerWindow = Windows(s.Pace)
	if s.Final != nil {
		f := *s.Final
		g.final = &f
	}
	for i := range s.Board {
		c := s.Board[i]
		g.clues[c.ID] = &c
		g.order = append(g.order, c.ID)
	}
	for _, p := range s.Players {
		g.scores[p.UserID] = s.Scores[p.UserID]
	}

	g.round = contracts.RoundSingle
	if g.roundDone(contracts.RoundSingle) && !s.NoDouble {
		g.round = contracts.RoundDouble
	}
	switch {
	case s.LastCorrect != "":
		g.control = s.LastCorrect
	case g.round == contracts.RoundDouble:
		g.control = g.lowestScore()
	case len(s.Players) > 0:
		g.control = s.Players[s.Pick(len(s.Players))].UserID
	}

	g.phase = contracts.GamePhaseBoard
	if c, ok := g.clues[s.ActiveClueID]; ok && c.State == contracts.ClueStateActive {
		g.active = c
		for u := range s.AttemptedByID {
			g.attempted[u] = true
		}
		g.phase = contracts.GamePhaseClueReading
		g.step = stepReading
		if c.DailyDouble {
			g.recoverDailyDouble(s.DDWager)
		}
	}
	// The boards are done: Final (with Double Schmegettes off, after the Single board).
	if g.roundDone(contracts.RoundDouble) || (s.NoDouble && g.roundDone(contracts.RoundSingle)) {
		g.recoverFinal(s)
	}
	return g
}

// Players are the game's contestants, in join order (a resumed game's absent ones too).
func (g *Game) Players() []Player { return g.s.Players }

// Phase is the current phase.
func (g *Game) Phase() contracts.GamePhase { return g.phase }

// Paused reports whether the game is waiting for the host device.
func (g *Game) Paused() bool { return g.paused }

// SoundOff reports whether the host device last said it has no sound.
func (g *Game) SoundOff() bool { return g.soundOff }

// PausedAt is when the current pause began (zero while running, or before the host first
// connected).
func (g *Game) PausedAt() time.Time { return g.pausedAt }

// PauseReason is why the game is paused: no host socket wins over no host sound.
func (g *Game) PauseReason() contracts.PauseReason {
	if g.online[g.s.HostID] == 0 {
		return contracts.PauseReasonHostAway
	}
	return contracts.PauseReasonHostSound
}

func (g *Game) pausedMsg() contracts.GamePaused {
	reason := g.PauseReason()
	return contracts.GamePaused{
		Type: "game_paused", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(), Paused: true, Reason: &reason,
	}
}

// HostSound records whether the host device has sound. Without it the game pauses as if
// the host had left, and it resumes only when the host has both a socket and sound.
func (g *Game) HostSound(now time.Time, user string, on bool) (Effects, error) {
	var e Effects
	if user != g.s.HostID {
		return e, reject(contracts.ErrorCodeNotHost)
	}
	if g.over || g.soundOff == !on {
		return e, ErrIgnored
	}
	g.soundOff = !on
	switch {
	case !on && !g.paused:
		return g.pause(now), nil
	case !on:
		// Already paused (the host is away): the reason stays host_away until it's back.
		return e, nil
	case g.paused && g.online[g.s.HostID] > 0:
		return g.resume(now), nil
	}
	return e, nil
}

// Deadline is when Timeout must be called; zero when nothing is pending.
func (g *Game) Deadline() time.Time {
	if !g.deadline.IsZero() {
		return g.deadline
	}
	return g.handoffAt
}

// Controller is the contestant in control.
func (g *Game) Controller() string { return g.control }

// Over reports whether the game has ended.
func (g *Game) Over() bool { return g.over }

// Scores returns a copy of the scores.
func (g *Game) Scores() map[string]int {
	out := make(map[string]int, len(g.scores))
	for k, v := range g.scores {
		out[k] = v
	}
	return out
}

func (g *Game) isContestant(user string) bool {
	_, ok := g.scores[user]
	return ok
}

func (g *Game) roundDone(r contracts.Round) bool {
	found := false
	for _, id := range g.order {
		c := g.clues[id]
		if c.Round != r {
			continue
		}
		found = true
		if c.State == contracts.ClueStateUnplayed || c.State == contracts.ClueStateActive {
			return false
		}
	}
	return found
}

// lowestScore picks Double Schmegettes' first controller: lowest score, join order on ties.
func (g *Game) lowestScore() string {
	best := ""
	for _, p := range g.s.Players {
		if best == "" || g.scores[p.UserID] < g.scores[best] {
			best = p.UserID
		}
	}
	return best
}

func ms(t time.Time) *int {
	if t.IsZero() {
		return nil
	}
	v := int(t.UnixMilli())
	return &v
}

func uid(s string) *contracts.Uuid {
	if s == "" {
		return nil
	}
	u := contracts.Uuid(s)
	return &u
}

func (g *Game) boardClue(c *Clue, host bool) contracts.BoardClue {
	bc := contracts.BoardClue{ClueId: contracts.Uuid(c.ID), Category: c.Category, Value: c.Value, State: c.State}
	if host && g.active == c && (c != g.final || g.finalShown) {
		text := c.Text
		bc.ClueText = &text
	}
	if g.active == c && c.DailyDouble {
		dd := true
		bc.DailyDouble = &dd
	}
	return bc
}

// Board is the current round's clues in board order (column, then row).
func (g *Game) Board(host bool) []contracts.BoardClue {
	out := []contracts.BoardClue{}
	ids := append([]string(nil), g.order...)
	sort.SliceStable(ids, func(i, j int) bool {
		a, b := g.clues[ids[i]], g.clues[ids[j]]
		if a.Col != b.Col {
			return a.Col < b.Col
		}
		return a.Row < b.Row
	})
	for _, id := range ids {
		if c := g.clues[id]; c.Round == g.round {
			out = append(out, g.boardClue(c, host))
		}
	}
	return out
}

func (g *Game) attemptedList() []contracts.Uuid {
	out := []contracts.Uuid{}
	for _, p := range g.s.Players {
		if g.attempted[p.UserID] {
			out = append(out, contracts.Uuid(p.UserID))
		}
	}
	return out
}

func (g *Game) phaseChanged(host bool) contracts.PhaseChanged {
	paused := g.paused
	m := contracts.PhaseChanged{
		Type: "phase_changed", RoomId: contracts.Uuid(g.s.RoomID), Seq: 0, Phase: g.phase,
		DeadlineAt: ms(g.deadline), AnsweringUserId: uid(g.answering),
		AttemptedUserIds: g.attemptedList(), ControllingUserId: uid(g.control), Paused: &paused,
		AnswerStage: g.stage(),
	}
	if g.active != nil {
		bc := g.boardClue(g.active, host)
		m.ActiveClue = &bc
	}
	if g.sendReveal {
		m.RevealUntil = ms(g.revealUntil)
	}
	w := g.wagerFields()
	m.WagerMin, m.WagerMax, m.Wager = w.min, w.max, w.wager
	m.FinalistUserIds, m.LockedUserIds, m.RevealOrder = w.finalists, w.locked, w.order
	return m
}

// emitPhase broadcasts the current phase, with the clue text for the host only. Both
// copies share one seq.
// stage is the answering player's stage, or nil when nobody is answering.
func (g *Game) stage() *contracts.AnswerStage {
	if g.step != stepAnswering || g.answering == "" || g.answerStage == "" {
		return nil
	}
	s := g.answerStage
	return &s
}

func (g *Game) emitPhase(e *Effects) {
	seq := g.s.NextSeq()
	all, host := g.phaseChanged(false), g.phaseChanged(true)
	all.Seq, host.Seq = seq, seq
	g.sendReveal = false
	e.sendSplit(all, host)
}

// SnapshotFields fills a room_snapshot with the game's state.
func (g *Game) SnapshotFields(m *contracts.RoomSnapshot, host bool) {
	m.Phase = g.phase
	m.Round = g.round
	m.Board = g.Board(host)
	m.ControllingUserId = uid(g.control)
	m.DeadlineAt = ms(g.deadline)
	// answerWindowMs is the begin stage, for older clients; answerStage and deadlineAt are
	// the real clock.
	buzz, answer := int(g.buzzWindow.Milliseconds()), int(AnswerBegin.Milliseconds())
	m.BuzzWindowMs, m.AnswerWindowMs = &buzz, &answer
	quick := g.s.QuickPicks
	m.QuickPicks = &quick
	m.AnsweringUserId = uid(g.answering)
	m.AnswerStage = g.stage()
	m.AttemptedUserIds = g.attemptedList()
	paused := g.paused
	m.Paused = &paused
	if g.paused {
		reason := g.PauseReason()
		m.PauseReason = &reason
	}
	m.Scores = contracts.RoomSnapshotScores(g.Scores())
	if g.active != nil {
		bc := g.boardClue(g.active, host)
		m.ActiveClue = &bc
		id := contracts.Uuid(g.active.ID)
		m.ActiveClueId = &id
	}
	w := g.wagerFields()
	m.WagerMin, m.WagerMax, m.Wager = w.min, w.max, w.wager
	m.FinalistUserIds, m.LockedUserIds, m.RevealOrder = w.finalists, w.locked, w.order
	g.overrideSnapshot(m, host)
}

// Pick starts a clue. Only the controller may pick, the host device included.
func (g *Game) Pick(now time.Time, user, clueID string) (Effects, error) {
	var e Effects
	if g.paused || g.over {
		return e, reject(contracts.ErrorCodeWrongPhase)
	}
	if g.phase != contracts.GamePhaseBoard || g.step != stepNone {
		return e, ErrIgnored // someone else's pick won
	}
	if user != g.control {
		return e, reject(contracts.ErrorCodeNotInControl)
	}
	c, ok := g.clues[clueID]
	if !ok || c.Round != g.round || c.State != contracts.ClueStateUnplayed {
		return e, ErrIgnored
	}
	c.State = contracts.ClueStateActive
	g.active = c
	g.attempted = map[string]bool{}
	g.lockouts = map[string]time.Time{}
	g.handoffAt = time.Time{}
	g.clueAnswers = nil
	g.controlAtPick = g.control
	e.record(Record{Kind: RevealClue, ClueID: c.ID})
	g.sendReveal = true
	if c.DailyDouble {
		g.revealUntil = now.Add(PickBlink)
		g.startDailyDouble(now, &e)
		return e, nil
	}
	g.revealUntil = now.Add(PickReveal)
	g.startReading(now, &e)
	return e, nil
}

// startReading shows the clue for the host device to read. Right after a pick the reading
// starts when the reveal ends; a re-read (after a pause) starts at once.
func (g *Game) startReading(now time.Time, e *Effects) {
	g.phase = contracts.GamePhaseClueReading
	g.step = stepReading
	g.answering = ""
	g.deadline = later(now, g.revealUntil).Add(ReadingTime(g.readingText()))
	g.emitPhase(e)
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// readingText is what the host device reads: the clue (a Daily Double says its wager first).
func (g *Game) readingText() string {
	if g.ddActive() {
		return DailyDoubleAnnouncement(g.ddWager) + " " + g.active.Text
	}
	return g.active.Text
}

// ReadingDone opens buzzing when the host device finishes reading the clue aloud.
func (g *Game) ReadingDone(now time.Time, user, clueID string) (Effects, error) {
	var e Effects
	if user != g.s.HostID {
		return e, reject(contracts.ErrorCodeNotHost)
	}
	if g.paused || g.active == nil || g.active.ID != clueID {
		return e, ErrIgnored
	}
	switch g.step {
	case stepReading:
		// Never during the pick reveal, whatever the speech does.
		if now.Before(g.revealUntil) {
			g.deadline = g.revealUntil
			return e, nil
		}
		g.afterReading(now, &e)
	case stepClueEnd:
		// The correct response has been read: back to the board shortly, never later
		// than the cap. During an override review, the review keeps the time instead.
		if g.reviewing {
			g.reviewLeft = min(g.reviewLeft, ResponseTail)
			return e, nil
		}
		if tail := now.Add(ResponseTail); tail.Before(g.deadline) {
			g.deadline = tail
		}
	case stepFinalCategory:
		// The title stays up at least FinalTitle, whatever the speech does.
		if gate := g.phaseStart.Add(FinalTitle); now.Before(gate) {
			g.deadline = gate
			return e, nil
		}
		g.startFinalWager(now, &e)
	case stepFinalReading:
		g.openFinalAnswers(now, &e)
	default:
		return e, ErrIgnored
	}
	return e, nil
}

// afterReading opens buzzing. On a Daily Double only the picker may buzz, for twice as long.
func (g *Game) afterReading(now time.Time, e *Effects) {
	g.openBuzzing(now, e)
}

func (g *Game) openBuzzing(now time.Time, e *Effects) {
	g.phase = contracts.GamePhaseBuzzingOpen
	g.step = stepBuzzing
	g.answering = ""
	window := g.buzzWindow
	if g.ddActive() {
		window = DDBuzzWindow(window)
	}
	g.deadline = now.Add(window)
	g.emitPhase(e)
}

// Buzz handles a buzzer press. Early presses lock the player out for 250 ms. On a Daily
// Double only the picker may buzz; anyone else's press is ignored.
func (g *Game) Buzz(now time.Time, user, clueID string) (Effects, error) {
	var e Effects
	if !g.isContestant(user) || g.paused || g.active == nil || g.active.ID != clueID ||
		(g.ddActive() && user != g.control) {
		return e, ErrIgnored
	}
	if g.attempted[user] {
		return e, reject(contracts.ErrorCodeAlreadyAttempted)
	}
	switch g.step {
	case stepReading:
		until := now.Add(Lockout)
		g.lockouts[user] = until
		e.send(contracts.BuzzResult{
			Type: "buzz_result", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(),
			UserId: contracts.Uuid(user), Outcome: contracts.BuzzResultOutcomeLockedOut, LockoutUntil: ms(until),
		})
		return e, nil
	case stepBuzzing:
		if now.Before(g.lockouts[user]) {
			return e, ErrIgnored
		}
		g.answering = user
		g.phase = contracts.GamePhaseAnswering
		g.step = stepAnswering
		g.startAnswer(now)
		e.send(contracts.BuzzResult{
			Type: "buzz_result", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(),
			UserId: contracts.Uuid(user), Outcome: contracts.BuzzResultOutcomeWon,
		})
		g.emitPhase(&e)
		return e, nil
	}
	return e, ErrIgnored
}

// startAnswer opens the begin stage. Its deadline is a cap until the player's device says
// it's listening, so a phone that never says so still gets ListenWait + AnswerBegin.
func (g *Game) startAnswer(now time.Time) {
	g.lastProg = time.Time{}
	g.lastProgText = ""
	g.answerStage = contracts.AnswerStageBegin
	g.listened = false
	g.answerCap = now.Add(ListenWait + AnswerBegin + AnswerGrace)
	g.deadline = g.answerCap
}

// AnswerStatus moves the answer's stages along: listening starts the begin stage's clock,
// and begun (the first word that isn't a filler) starts the finish stage.
func (g *Game) AnswerStatus(now time.Time, user, clueID string, status contracts.AnswerStatusStatus) (Effects, error) {
	var e Effects
	if g.step != stepAnswering || user != g.answering || g.active == nil || g.active.ID != clueID || g.paused {
		return e, ErrIgnored
	}
	switch {
	case status == contracts.AnswerStatusStatusListening && g.answerStage == contracts.AnswerStageBegin && !g.listened:
		g.listened = true
		if d := now.Add(AnswerBegin + AnswerGrace); d.Before(g.answerCap) {
			g.deadline = d
		}
	case status == contracts.AnswerStatusStatusBegun && g.answerStage == contracts.AnswerStageBegin:
		g.answerStage = contracts.AnswerStageFinish
		g.deadline = now.Add(AnswerFinish + AnswerGrace)
	default:
		return e, ErrIgnored
	}
	g.emitPhase(&e)
	return e, nil
}

// Progress relays the answering player's interim transcript, at most every 250 ms.
func (g *Game) Progress(now time.Time, user, text string) (Effects, error) {
	var e Effects
	if g.phase == contracts.GamePhaseFinalAnswer {
		return e, g.saveDraft(user, text)
	}
	if g.step != stepAnswering || user != g.answering || g.paused {
		return e, ErrIgnored
	}
	g.lastProgText = text // judged if the finish stage runs out before the final transcript
	if !g.lastProg.IsZero() && now.Sub(g.lastProg) < ProgressEvery {
		return e, ErrIgnored
	}
	g.lastProg = now
	e.send(contracts.LiveTranscript{
		Type: "answer_progress", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(),
		UserId: contracts.Uuid(user), Text: text,
	})
	return e, nil
}

// Answer judges the answering player's final transcript, and the recognizer's other guesses
// (most likely first) when the phone sent them.
func (g *Game) Answer(now time.Time, user, clueID, text string, alternatives ...string) (Effects, error) {
	var e Effects
	if g.phase == contracts.GamePhaseFinalAnswer {
		return e, reject(contracts.ErrorCodeWrongPhase) // Final answers are typed
	}
	if g.step != stepAnswering || user != g.answering || g.active == nil || g.active.ID != clueID || g.paused {
		return e, ErrIgnored
	}
	g.judge(now, &e, append([]string{text}, alternatives...))
	return e, nil
}

// judge scores the answering player's transcripts, most likely first.
func (g *Game) judge(now time.Time, e *Effects, heard []string) {
	c, user := g.active, g.answering
	dd := g.ddActive()
	value := c.Value
	if dd {
		value = g.ddWager
	}
	res := judge.Judge(heard, c.Response)
	correct := res.Correct
	text := heard[res.Index] // what the TV shows and history keeps: the transcript that matched
	verdict, delta := contracts.VerdictIncorrect, -value
	if correct {
		verdict, delta = contracts.VerdictCorrect, value
	}
	g.scores[user] += delta
	g.attempted[user] = true
	g.answering = ""
	g.answerStage = ""
	id := g.s.NewID()
	e.record(Record{Kind: RecordAnswer, AnswerID: id, ClueID: c.ID, UserID: user, Answer: text, Verdict: verdict, Delta: delta,
		Source: contracts.AnswerSourceVoice, Rule: res.Rule, Heard: heard, MatchedIndex: res.Index})
	g.clueAnswers = append(g.clueAnswers, &judged{id: id, user: user, text: text, verdict: verdict, delta: delta, amount: value,
		judgeVerdict: verdict, rule: res.Rule})

	seq := g.s.NextSeq()
	all := contracts.AnswerJudged{
		Type: "answer_judged", RoomId: contracts.Uuid(g.s.RoomID), Seq: seq, AnswerId: contracts.Uuid(id),
		UserId: contracts.Uuid(user), Answer: text, Verdict: verdict, ScoreDelta: delta,
		Scores: contracts.AnswerJudgedScores(g.Scores()),
	}
	if dd {
		all.Wager = &value
	}
	host := all
	if correct {
		resp := c.Response
		host.CorrectResponse = &resp
	}
	e.sendSplit(all, host)

	if correct {
		g.control = user
		g.endClue(now, e, contracts.ClueStateAnswered)
		return
	}
	if dd {
		// Nobody else may answer a Daily Double.
		g.endClue(now, e, contracts.ClueStateUnanswered)
		return
	}
	g.afterMiss(now, e)
}

// afterMiss reopens buzzing while a connected contestant hasn't tried, else ends the clue.
func (g *Game) afterMiss(now time.Time, e *Effects) {
	for _, p := range g.s.Players {
		if !g.attempted[p.UserID] && g.online[p.UserID] > 0 {
			g.openBuzzing(now, e)
			return
		}
	}
	g.endClue(now, e, contracts.ClueStateUnanswered)
}

func (g *Game) endClue(now time.Time, e *Effects, state contracts.ClueState) {
	c := g.active
	c.State = state
	g.answering = ""
	g.step = stepClueEnd
	g.deadline = now.Add(ClueEndPause)
	e.record(Record{Kind: FinishClue, ClueID: c.ID, State: state})

	seq := g.s.NextSeq()
	all := contracts.ClueEnded{
		Type: "clue_ended", RoomId: contracts.Uuid(g.s.RoomID), Seq: seq, ClueId: contracts.Uuid(c.ID),
		State: contracts.ClueEndedState(state), ControllingUserId: uid(g.control),
		Scores: contracts.ClueEndedScores(g.Scores()),
	}
	host := all
	resp := c.Response
	host.CorrectResponse = &resp
	e.sendSplit(all, host)
}

// Timeout fires the pending deadline.
func (g *Game) Timeout(now time.Time) Effects {
	var e Effects
	if g.paused {
		return e
	}
	if g.deadline.IsZero() {
		if !g.handoffAt.IsZero() && !now.Before(g.handoffAt) {
			g.handOff(&e)
		}
		return e
	}
	if now.Before(g.deadline) {
		return e
	}
	g.deadline = time.Time{}
	switch g.step {
	case stepReading:
		g.afterReading(now, &e)
	case stepBuzzing:
		if g.ddActive() {
			// The picker never buzzed: no answer, so it costs the wager.
			g.answering = g.control
			g.judge(now, &e, []string{""})
			break
		}
		g.endClue(now, &e, contracts.ClueStateUnanswered)
	case stepAnswering:
		// Out of time while finishing: judge what was heard. Silence counts as wrong, as on
		// the show.
		heard := ""
		if g.answerStage == contracts.AnswerStageFinish {
			heard = g.lastProgText
		}
		g.judge(now, &e, []string{heard})
	case stepClueEnd:
		g.active = nil
		g.attempted = map[string]bool{}
		g.nextAfterClue(now, &e)
	case stepInterstitial:
		g.phase = contracts.GamePhaseBoard
		g.step = stepNone
		g.emitPhase(&e)
		g.checkControl(now)
	default:
		g.wagerTimeout(now, &e)
	}
	return e
}

// checkControl arms the handoff when the board is up and the controller is offline, and
// disarms it otherwise. An armed handoff keeps its original time.
func (g *Game) checkControl(now time.Time) {
	if g.paused || g.over || g.phase != contracts.GamePhaseBoard || g.step != stepNone ||
		g.control == "" || g.online[g.control] > 0 {
		g.handoffAt = time.Time{}
		return
	}
	if g.handoffAt.IsZero() {
		g.handoffAt = now.Add(ControlGrace)
	}
}

// handOff gives control to the next connected contestant after the controller, in join
// order. With nobody connected, control stays; the next contestant to connect re-arms it.
// After a server restart control comes from the last correct answer (Setup.LastCorrect),
// so a handoff made before the restart is not restored.
func (g *Game) handOff(e *Effects) {
	g.handoffAt = time.Time{}
	n := len(g.s.Players)
	at := -1
	for i, p := range g.s.Players {
		if p.UserID == g.control {
			at = i
		}
	}
	for k := 1; k < n; k++ {
		p := g.s.Players[(at+k+n)%n]
		if p.UserID != g.control && g.online[p.UserID] > 0 {
			g.control = p.UserID
			g.emitPhase(e)
			return
		}
	}
}

func (g *Game) nextAfterClue(now time.Time, e *Effects) {
	if !g.roundDone(g.round) {
		g.phase = contracts.GamePhaseBoard
		g.step = stepNone
		g.emitPhase(e)
		g.checkControl(now)
		return
	}
	// With Double Schmegettes off there is no Double board: Final follows Single.
	if g.round == contracts.RoundSingle && !g.s.NoDouble && !g.roundDone(contracts.RoundDouble) {
		g.round = contracts.RoundDouble
		g.control = g.lowestScore()
		g.step = stepInterstitial
		g.deadline = now.Add(Interstitial)
		e.send(contracts.RoundStarted{
			Type: "round_started", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(),
			Round: g.round, Board: g.Board(false), ControllingUserId: uid(g.control),
		})
		return
	}
	if g.final != nil {
		g.startFinal(now, e)
		return
	}
	g.finish(now, e)
}

func (g *Game) finish(now time.Time, e *Effects) {
	g.over = true
	g.phase = contracts.GamePhaseFinished
	g.step = stepNone
	g.deadline = time.Time{}
	g.clueAnswers = nil
	e.record(Record{Kind: EndGame})
	g.emitPhase(e)
	over := contracts.GameOver{
		Type: "game_over", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(), Results: g.Results(),
		StartedAt: ms(g.s.StartedAt), FinishedAt: ms(now),
	}
	if g.finalSkipped {
		skipped := true
		over.FinalSkipped = &skipped
	}
	e.send(over)
}

// Results ranks contestants, highest score first; ties share a placement (1, 1, 3).
func (g *Game) Results() []contracts.GameOverResultsElem {
	players := append([]Player(nil), g.s.Players...)
	sort.SliceStable(players, func(i, j int) bool { return g.scores[players[i].UserID] > g.scores[players[j].UserID] })
	out := make([]contracts.GameOverResultsElem, 0, len(players))
	for i, p := range players {
		place := i + 1
		if i > 0 && g.scores[p.UserID] == out[i-1].Score {
			place = out[i-1].Placement
		}
		out = append(out, contracts.GameOverResultsElem{
			UserId: contracts.Uuid(p.UserID), DisplayName: p.Name, Score: g.scores[p.UserID], Placement: place,
		})
	}
	return out
}

// Connect counts a socket. The host device's first socket resumes a paused game.
func (g *Game) Connect(now time.Time, user string) Effects {
	g.online[user]++
	if user == g.s.HostID && g.online[user] == 1 && g.paused {
		if g.soundOff {
			// Back, but still without sound: paused now for that reason.
			var e Effects
			if !g.over {
				e.send(g.pausedMsg())
			}
			return e
		}
		return g.resume(now)
	}
	if g.isContestant(user) {
		g.checkControl(now)
	}
	return Effects{}
}

// Disconnect drops a socket. The host device's last socket pauses the game; a player who
// drops while answering loses nothing and can't try this clue again. A Daily Double is the
// exception: its buzz and answer windows keep running, and no answer costs the wager.
func (g *Game) Disconnect(now time.Time, user string) Effects {
	var e Effects
	if g.online[user] > 0 {
		g.online[user]--
	}
	if g.online[user] > 0 {
		return e
	}
	if user == g.s.HostID {
		return g.pause(now)
	}
	if user == g.control {
		g.checkControl(now)
	}
	if !g.paused && g.step == stepAnswering && g.answering == user && !g.ddActive() {
		g.attempted[user] = true
		g.answering = ""
		g.afterMiss(now, &e)
	}
	return e
}

func (g *Game) pause(now time.Time) Effects {
	var e Effects
	if g.paused || g.over {
		if g.paused && !g.over && g.soundOff {
			// Paused for sound, and now the host left too: say so.
			e.send(g.pausedMsg())
		}
		g.paused = true
		return e
	}
	left := g.timeLeft(now)
	if g.reviewing && g.step == stepClueEnd {
		left = g.reviewLeft
	}
	g.closeReview(&e) // the review closes; the step keeps its time left
	g.paused = true
	g.remaining = left
	g.deadline = time.Time{}
	g.handoffAt = time.Time{}
	// The clue is read again on resume, without the reveal.
	g.revealUntil, g.sendReveal = time.Time{}, false
	// A player cut off mid-answer may try again when the clue is re-read.
	if g.step == stepAnswering {
		g.answering = ""
		g.answerStage = ""
	}
	g.pausedAt = now
	e.send(g.pausedMsg())
	return e
}

func (g *Game) resume(now time.Time) Effects {
	var e Effects
	g.paused = false
	g.pausedAt = time.Time{}
	if g.over {
		return e
	}
	e.send(contracts.GamePaused{Type: "game_paused", RoomId: contracts.Uuid(g.s.RoomID), Seq: g.s.NextSeq(), Paused: false})
	switch g.step {
	case stepReading, stepBuzzing, stepAnswering:
		// The clue is read again from the start; who already tried stays out.
		g.lockouts = map[string]time.Time{}
		g.startReading(now, &e)
	case stepClueEnd:
		left := g.remaining
		if left <= 0 {
			left = ClueEndPause
		}
		g.deadline = now.Add(left)
	case stepInterstitial:
		g.deadline = now.Add(Interstitial)
	case stepNone:
		g.emitPhase(&e)
		g.checkControl(now)
	default:
		g.resumeWager(now, &e)
	}
	return e
}
