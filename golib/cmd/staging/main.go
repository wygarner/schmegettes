// Command staging runs the api and game programs side by side on staging's one machine, so
// staging fits Fly's free allowance. Production runs them as separate apps.
// See docs/system-docs/operations/deployment.md ("Staging runs on one machine").
package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"schmegettes/golib/logging"
)

// grace is how long the programs get to stop after SIGTERM. Shorter than staging/fly.toml's
// kill_timeout (30 s), longer than game's own drain (20 s).
const grace = 25 * time.Second

// program is one child: its path, and the port it listens on.
type program struct {
	name string
	path string
	args []string
	port string
}

func main() {
	logging.Setup("staging", os.Getenv("APP_ENV"), os.Getenv("LOG_LEVEL"))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(run(ctx, []program{
		{name: "api", path: "/api", port: "3001"},
		{name: "game", path: "/game", port: "3002"},
	}, os.Environ(), grace))
}

type exit struct {
	name string
	code int
}

// run starts the programs and waits for all of them. It returns 0 when ctx ended (a SIGTERM),
// and 1 when a program exited by itself or didn't start: the rest are stopped, and the machine
// restarts. Programs that ignore SIGTERM are killed after grace.
func run(ctx context.Context, programs []program, env []string, grace time.Duration) int {
	exits := make(chan exit, len(programs))
	running := map[string]*exec.Cmd{}
	code := 0
	for _, p := range programs {
		cmd := exec.Command(p.path, p.args...)
		cmd.Env = withPort(env, p.port)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		if err := cmd.Start(); err != nil {
			slog.Error("child not started", "child", p.name, "err", err)
			code = 1
			break
		}
		slog.Info("child started", "child", p.name, "port", p.port)
		running[p.name] = cmd
		go func() { exits <- exit{p.name, exitCode(cmd.Wait())} }()
	}

	if code == 0 {
		select {
		case <-ctx.Done():
			slog.Info("stopping")
		case e := <-exits:
			delete(running, e.name)
			// Both can be ready at once; a stop in progress is not a failure.
			if ctx.Err() == nil {
				slog.Error("child exited", "child", e.name, "exit_code", e.code)
				code = 1
			}
		}
	}

	for _, cmd := range running {
		_ = cmd.Process.Signal(syscall.SIGTERM)
	}
	deadline := time.After(grace)
	for len(running) > 0 {
		select {
		case e := <-exits:
			delete(running, e.name)
		case <-deadline:
			for name, cmd := range running {
				slog.Warn("child killed", "child", name)
				_ = cmd.Process.Kill()
			}
			deadline = nil
		}
	}
	return code
}

// withPort is env with PORT set to port, replacing any PORT already there.
func withPort(env []string, port string) []string {
	out := make([]string, 0, len(env)+1)
	for _, kv := range env {
		if !strings.HasPrefix(kv, "PORT=") {
			out = append(out, kv)
		}
	}
	return append(out, "PORT="+port)
}

func exitCode(err error) int {
	if err == nil {
		return 0
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode()
	}
	return -1
}
