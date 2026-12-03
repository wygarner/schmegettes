# Schmegettes

A multiplayer quiz-show party game: share a room code, buzz from your phone, answer out loud.

https://github.com/user-attachments/assets/f329fb68-95f3-4357-a8ab-e7b4435be23a

## How to play

You need a TV, a device to host on (a recent iPhone, iPad or computer), and a phone for each player. Up to 6 people can play, and players don't need an account.

### Set up

1. **Host:** open [schmegettes.app](https://schmegettes.app) and choose **Host a game**. Hosting is invite-only: the first time, enter the host code you were given.
2. **Host:** mirror your screen to the TV, for example with AirPlay. The TV shows the room code and a QR code. To play too, press **Join** on the host device.
3. **Players:** scan the QR code, or go to [schmegettes.app/join](https://schmegettes.app/join) and enter the room code. Use Safari or Chrome, and allow the microphone: you answer out loud.
4. **Host:** press **Start** when everyone's name is in. The first game on a device waits while the narrator's voice downloads (about 63 MB).

### Play a clue

1. **Pick.** The player in control taps a clue on their phone, or presses their buzzer and says one ("Science for 400"). The game chooses who picks first.
2. **Listen.** The TV reads the clue aloud. Buzz before it finishes and you're locked out for a quarter of a second.
3. **Buzz.** When your buzzer lights up, you have 9 seconds. The first buzz answers.
4. **Answer out loud.** Start within 6 seconds. "What is…" is optional, and small slips are forgiven.
5. **Score.** If you're right, you gain the clue's value and pick next. If you're wrong or say nothing, you lose it, and everyone who hasn't tried can buzz.

If the game misjudges an answer, the host can press **Override** while the correct response is on the TV.

### Win the game

- **Two boards.** Clues are worth $200 to $800 on the first board and $400 to $1,600 on the second, Double Schmegettes.
- **Daily Doubles.** If you pick one, only you answer. First wager from $5 up to your score or the board's top value, whichever is more.
- **Final Schmegettes.** Everyone above $0 sees the category, makes a secret wager of up to their whole score, then has 30 seconds to type an answer.
- **Highest score wins.** The host can press **Rematch** to play again with a fresh board.

For a shorter game, the host can turn off Double Schmegettes in the lobby's game options (⚙), which also set the difficulty and seasons.

## Development

| Package | Language | What it is |
|---|---|---|
| [`shared/`](shared/) | JSON Schema / OpenAPI | Contracts and domain vocabulary. Builds first. |
| [`web/`](web/) | TypeScript, React, Mantine | Player and host UI |
| [`devtools/`](devtools/) | TypeScript | Internal prototype host |
| [`api/`](api/SETUP.md) | Go | REST: profiles, rooms, game history |
| [`game/`](game/) | Go | Realtime game server (WebSockets) |
| [`worker/`](worker/) | Python | Jobs: clue imports and difficulty rating (appeal judging planned) |
| [`supabase/`](supabase/) | SQL | Migrations, row-level security, tests |
| [`ops/grafana/`](docs/system-docs/operations/observability.md) | Terraform | Alerts, dashboard and uptime checks in Grafana Cloud |

Start with [docs/system-docs/engineering/stack.md](docs/system-docs/engineering/stack.md) and [developer-setup.md](docs/system-docs/engineering/developer-setup.md).

```bash
mise install && mise run setup
mise run db:start       # first time: prints the anon key for the .env files
bun run dev             # starts local Supabase if needed, then web, api, game, and worker
```

Agents: `/product`, `/engineering`, `/implement`, `/designer` (in `.claude/commands/`). The lifecycle is in [development-workflow.md](docs/system-docs/engineering/development-workflow.md).

## License

Schmegettes is licensed under the [GNU General Public License v3.0](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) to contribute and [SECURITY.md](SECURITY.md) to report a vulnerability.
