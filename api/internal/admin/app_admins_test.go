package admin

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"schmegettes/golib/auth"
)

var (
	gail     = "Gail"
	by       = adminID
	appAdmin = AppAdmin{UserID: host.UserID, Name: &name, Email: mail, AddedAt: t0, AddedBy: &by, AddedByName: &gail}
)

const (
	appAdminsPath = "/v1/admin/app-admins"
	lookupPath    = "/v1/admin/app-admins/lookup"
)

var (
	removePath = appAdminsPath + "/" + host.UserID
	lookupBody = `{"email":"SAM@example.com "}`
	grantBody  = `{"userId":"` + host.UserID + `","email":"sam@example.com"}`
)

func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var logs bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(before) })
	return &logs
}

func TestAppAdminsList(t *testing.T) {
	rec := call(t, &fakeStore{}, "GET", appAdminsPath, "")
	for _, want := range []string{`"name":"Priya"`, `"addedBy":{"name":"Gail"}`, `"addedBy":null`, `"addedAt":"2026-11-17T12:00:00Z"`} {
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%d, no %s in %s", rec.Code, want, rec.Body)
		}
	}
}

func TestLookupAccount(t *testing.T) {
	store := &fakeStore{}
	rec := call(t, store, "POST", lookupPath, lookupBody)
	if rec.Code != 200 || store.email != "SAM@example.com " || !strings.Contains(rec.Body.String(), `"createdAt":"2026-11-17T12:00:00Z"`) {
		t.Errorf("%d %s, store got %q", rec.Code, rec.Body, store.email)
	}
}

func TestAppAdminProblems(t *testing.T) {
	for _, c := range []struct {
		path string
		err  error
		code int
		kind string
	}{
		{lookupPath, ErrNoAccount, 422, "no-account"},
		{lookupPath, ErrAlreadyAdmin, 409, "already-admin"},
		{lookupPath, ErrNotFound, 404, "not-found"},
		{appAdminsPath, ErrAccountChanged, 409, "account-changed"},
		{appAdminsPath, ErrAlreadyAdmin, 409, "already-admin"},
		{appAdminsPath, ErrNotFound, 404, "not-found"},
	} {
		logs := captureLogs(t)
		body := lookupBody
		if c.path == appAdminsPath {
			body = grantBody
		}
		rec := call(t, &fakeStore{err: c.err}, "POST", c.path, body)
		if rec.Code != c.code || !strings.Contains(rec.Body.String(), "/problems/"+c.kind+`"`) {
			t.Errorf("%s %v → %d %s", c.path, c.err, rec.Code, rec.Body)
		}
		if logs.Len() != 0 {
			t.Errorf("%s %v logged %s", c.path, c.err, logs)
		}
	}
	for _, c := range []struct{ method, path string }{{"GET", appAdminsPath}, {"DELETE", removePath}} {
		if rec := call(t, &fakeStore{err: ErrNotFound}, c.method, c.path, ""); rec.Code != 404 {
			t.Errorf("%s %s → %d", c.method, c.path, rec.Code)
		}
	}
}

// The alert matches the message; the fields are exactly these, and never an email or a name.
func TestAppAdminLogs(t *testing.T) {
	for _, c := range []struct {
		method, path, body, level, msg string
	}{
		{"POST", appAdminsPath, grantBody, "WARN", "app admin added"},
		{"DELETE", removePath, "", "INFO", "app admin removed"},
	} {
		logs := captureLogs(t)
		if rec := call(t, &fakeStore{}, c.method, c.path, c.body); rec.Code >= 300 {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		var line map[string]any
		if err := json.Unmarshal(logs.Bytes(), &line); err != nil {
			t.Fatalf("one log line: %v %s", err, logs)
		}
		if line["level"] != c.level || line["msg"] != c.msg || line["user_id"] != adminID || line["target_user_id"] != host.UserID {
			t.Errorf("log line %v", line)
		}
		want := []string{"level", "msg", "request_id", "target_user_id", "time", "user_id"}
		if got := slices.Sorted(maps.Keys(line)); !slices.Equal(got, want) {
			t.Errorf("fields %v", got)
		}
		// Nothing changed (a retry, or someone was first): nothing logged.
		logs.Reset()
		if rec := call(t, &fakeStore{existing: true}, c.method, c.path, c.body); rec.Code >= 300 || logs.Len() != 0 {
			t.Errorf("%s unchanged → %d, logged %s", c.msg, rec.Code, logs)
		}
	}
	for _, c := range []struct{ method, path, body, msg string }{
		{"GET", appAdminsPath, "", "app admin list failed"},
		{"POST", lookupPath, lookupBody, "app admin lookup failed"},
		{"POST", appAdminsPath, grantBody, "app admin grant failed"},
		{"DELETE", removePath, "", "app admin removal failed"},
	} {
		logs := captureLogs(t)
		// 500 isn't in the contract, so this doesn't go through call's response check.
		rec := callUnchecked(&fakeStore{err: errors.New("boom")}, c.method, c.path, c.body)
		if rec.Code != http.StatusInternalServerError || !strings.Contains(logs.String(), c.msg) ||
			strings.Contains(strings.ToLower(logs.String()), "example.com") {
			t.Errorf("%s → %d, logged %s", c.msg, rec.Code, logs)
		}
	}
}

// Integration tests (see store_test.go).

func (e env) makeGrantor(t *testing.T, c auth.Claims) {
	e.owner(t, func(conn *pgx.Conn) error {
		_, err := conn.Exec(context.Background(), "insert into private.admins (user_id, can_grant) values ($1, true)", c.UserID)
		return err
	})
}

func (e env) emailOf(t *testing.T, c auth.Claims) (email string) {
	e.owner(t, func(conn *pgx.Conn) error {
		return conn.QueryRow(context.Background(), "select email from auth.users where id = $1", c.UserID).Scan(&email)
	})
	return email
}

func (e env) auditCount(t *testing.T, action string, c auth.Claims) (n int) {
	e.owner(t, func(conn *pgx.Conn) error {
		return conn.QueryRow(context.Background(),
			"select count(*) from private.audit_log where action = $1 and subject_id = $2", action, c.UserID).Scan(&n)
	})
	return n
}

func TestAppAdminStore(t *testing.T) {
	e := setupDB(t)
	ctx := context.Background()
	grantor, full, pat := e.account(t), e.account(t), e.account(t)
	e.makeGrantor(t, grantor)
	e.makeAdmin(t, full)
	email := e.emailOf(t, pat)

	for who, c := range map[string]auth.Claims{"full admin": full, "player": pat, "guest": e.guest(t)} {
		for _, candidate := range []string{email, "", "\x00", strings.Repeat("x", 9000)} {
			if _, err := e.store.LookupAccount(ctx, c, candidate); !errors.Is(err, ErrNotFound) {
				t.Errorf("%s lookup: %v", who, err)
			}
		}
		if _, _, err := e.store.GrantAppAdmin(ctx, c, pat.UserID, email); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s grant: %v", who, err)
		}
		if _, err := e.store.RevokeAppAdmin(ctx, c, pat.UserID); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s revoke: %v", who, err)
		}
		if _, err := e.store.AppAdmins(ctx, c); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s list: %v", who, err)
		}
	}

	found, err := e.store.LookupAccount(ctx, grantor, " "+strings.ToUpper(email))
	if err != nil || found.UserID != pat.UserID || found.Email != email || found.CreatedAt.IsZero() {
		t.Fatalf("lookup: %+v %v", found, err)
	}
	if _, err := e.store.LookupAccount(ctx, grantor, "nobody@example.test"); !errors.Is(err, ErrNoAccount) {
		t.Errorf("unknown email: %v", err)
	}
	if _, err := e.store.LookupAccount(ctx, grantor, e.emailOf(t, full)); !errors.Is(err, ErrAlreadyAdmin) {
		t.Errorf("a full admin: %v", err)
	}
	if _, _, err := e.store.GrantAppAdmin(ctx, grantor, pat.UserID, "other@example.test"); !errors.Is(err, ErrAccountChanged) {
		t.Errorf("changed email: %v", err)
	}
	if _, _, err := e.store.GrantAppAdmin(ctx, grantor, full.UserID, e.emailOf(t, full)); !errors.Is(err, ErrAlreadyAdmin) {
		t.Errorf("granting a full admin: %v", err)
	}

	// Two grantors at once: one app admin, one audit entry, and both succeed.
	second := e.account(t)
	e.makeGrantor(t, second)
	both := func(fn func(auth.Claims) (bool, error)) (changed int) {
		var wg sync.WaitGroup
		results, errs := make([]bool, 2), make([]error, 2)
		for i, c := range []auth.Claims{grantor, second} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				results[i], errs[i] = fn(c)
			}()
		}
		wg.Wait()
		if errs[0] != nil || errs[1] != nil {
			t.Fatal(errs)
		}
		for _, r := range results {
			if r {
				changed++
			}
		}
		return changed
	}
	added := both(func(c auth.Claims) (bool, error) {
		a, added, err := e.store.GrantAppAdmin(ctx, c, pat.UserID, email)
		if err == nil && (a.UserID != pat.UserID || a.Email != email || a.AddedBy == nil) {
			err = fmt.Errorf("granted %+v", a)
		}
		return added, err
	})
	if n := e.auditCount(t, "app_admin_added", pat); added != 1 || n != 1 {
		t.Errorf("added %d times, %d audit entries", added, n)
	}

	if _, err := e.store.CurrentCode(ctx, pat); err != nil {
		t.Errorf("an app admin reading the code: %v", err)
	}
	if _, err := e.store.Hosts(ctx, pat); !errors.Is(err, ErrNotFound) {
		t.Errorf("an app admin listing hosts: %v", err)
	}
	list, err := e.store.AppAdmins(ctx, second)
	if err != nil || len(list) == 0 || list[0].UserID != pat.UserID {
		t.Errorf("list: %+v %v", list, err)
	}

	removed := both(func(c auth.Claims) (bool, error) { return e.store.RevokeAppAdmin(ctx, c, pat.UserID) })
	if n := e.auditCount(t, "app_admin_removed", pat); removed != 1 || n != 1 {
		t.Errorf("removed %d times, %d audit entries", removed, n)
	}
	if _, err := e.store.CurrentCode(ctx, pat); !errors.Is(err, ErrNotFound) {
		t.Errorf("removed, reading the code: %v", err)
	}
}
