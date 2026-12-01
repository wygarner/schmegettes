package main

import (
	"context"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// TestMain doubles as the child program: with STAGING_TEST_DIR set it records its PORT in
// <dir>/<name> and then behaves as its mode says.
func TestMain(m *testing.M) {
	dir := os.Getenv("STAGING_TEST_DIR")
	if dir == "" {
		os.Exit(m.Run())
	}
	name, mode := os.Args[1], os.Args[2]
	write := func(file, text string) { _ = os.WriteFile(filepath.Join(dir, file), []byte(text), 0o600) }
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM)
	write(name, os.Getenv("PORT"))
	if mode == "fail" {
		// Not before the other child can record a signal.
		for range 500 {
			if _, err := os.Stat(filepath.Join(dir, "game")); err == nil {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		os.Exit(7)
	}
	if mode == "ignore" {
		for {
			<-sig
			write(name+".term", "ignored")
		}
	}
	<-sig
	write(name+".term", "stopped")
	os.Exit(0)
}

func children(apiMode, gameMode string) []program {
	self := os.Args[0]
	return []program{
		{name: "api", path: self, args: []string{"api", apiMode}, port: "3001"},
		{name: "game", path: self, args: []string{"game", gameMode}, port: "3002"},
	}
}

func testEnv(dir string) []string {
	return append(os.Environ(), "STAGING_TEST_DIR="+dir, "PORT=9999")
}

func read(t *testing.T, dir, file string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, file))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(b)
}

func waitFor(t *testing.T, dir string, files ...string) {
	t.Helper()
	for _, f := range files {
		for i := 0; read(t, dir, f) == ""; i++ {
			if i > 1000 {
				t.Fatalf("%s never appeared", f)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}

func start(ctx context.Context, programs []program, dir string, grace time.Duration) <-chan int {
	done := make(chan int, 1)
	go func() { done <- run(ctx, programs, testEnv(dir), grace) }()
	return done
}

func result(t *testing.T, done <-chan int) int {
	t.Helper()
	select {
	case code := <-done:
		return code
	case <-time.After(15 * time.Second):
		t.Fatal("run did not return")
		return -1
	}
}

func TestEachChildGetsItsPortAndSIGTERMStopsBoth(t *testing.T) {
	dir := t.TempDir()
	ctx, stop := context.WithCancel(context.Background())
	done := start(ctx, children("run", "run"), dir, 10*time.Second)
	waitFor(t, dir, "api", "game")
	if api, game := read(t, dir, "api"), read(t, dir, "game"); api != "3001" || game != "3002" {
		t.Errorf("ports %q %q", api, game)
	}
	stop()
	if code := result(t, done); code != 0 {
		t.Errorf("exit %d, want 0", code)
	}
	if read(t, dir, "api.term") != "stopped" || read(t, dir, "game.term") != "stopped" {
		t.Error("a child did not get SIGTERM")
	}
}

func TestOneChildExitingStopsTheOther(t *testing.T) {
	dir := t.TempDir()
	done := start(context.Background(), children("fail", "run"), dir, 10*time.Second)
	if code := result(t, done); code != 1 {
		t.Errorf("exit %d, want 1", code)
	}
	if read(t, dir, "game.term") != "stopped" {
		t.Error("game was not stopped")
	}
}

func TestAChildThatIgnoresSIGTERMIsKilledAtTheLimit(t *testing.T) {
	dir := t.TempDir()
	ctx, stop := context.WithCancel(context.Background())
	done := start(ctx, children("run", "ignore"), dir, 300*time.Millisecond)
	waitFor(t, dir, "api", "game")
	stop()
	if code := result(t, done); code != 0 {
		t.Errorf("exit %d, want 0", code)
	}
	if read(t, dir, "game.term") != "ignored" {
		t.Error("game did not get SIGTERM before it was killed")
	}
}

func TestAChildThatCannotStartStopsTheRest(t *testing.T) {
	dir := t.TempDir()
	programs := children("run", "run")
	programs[1].path = filepath.Join(dir, "missing")
	done := start(context.Background(), programs, dir, 10*time.Second)
	if code := result(t, done); code != 1 {
		t.Errorf("exit %d, want 1", code)
	}
}

func TestWithPortReplacesPort(t *testing.T) {
	got := strings.Join(withPort([]string{"A=1", "PORT=8080", "B=2"}, "3001"), " ")
	if got != "A=1 B=2 PORT=3001" {
		t.Errorf("got %q", got)
	}
}
