package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/routers/gorillamux"

	"schmegettes/api/internal/admin"
	"schmegettes/api/internal/notices"
	"schmegettes/api/internal/staffaccess"
	"schmegettes/golib/auth"
)

// Tokens the fake verifier accepts, and what kind of admin each is.
const (
	adminID    = "11111111-1111-4111-8111-111111111111" // full admin
	nonAdminID = "22222222-2222-4222-8222-222222222222"
	guestID    = "33333333-3333-4333-8333-333333333333"
	appID      = "44444444-4444-4444-8444-444444444444" // app admin
	grantorID  = "55555555-5555-4555-8555-555555555555"
)

type tokens struct{}

func (tokens) Verify(token string) (auth.Claims, error) {
	id := map[string]string{"admin": adminID, "member": nonAdminID, "guest": guestID, "app": appID, "grantor": grantorID}[token]
	if id == "" {
		return auth.Claims{}, errors.New("bad token")
	}
	return auth.Claims{UserID: id, Raw: []byte(`{}`)}, nil
}

// The stores stand in for the database, which decides every level (supabase/tests/app_admins.test.sql).
type adminStore struct{}

func check(c auth.Claims) error {
	if c.UserID != adminID && c.UserID != grantorID {
		return admin.ErrNotFound
	}
	return nil
}
func checkApp(c auth.Claims) error {
	if c.UserID == appID {
		return nil
	}
	return check(c)
}
func checkGrantor(c auth.Claims) error {
	if c.UserID != grantorID {
		return admin.ErrNotFound
	}
	return nil
}
func (adminStore) CurrentCode(_ context.Context, c auth.Claims) (admin.HostCode, error) {
	return admin.HostCode{Code: "K7RXM2PQ"}, checkApp(c)
}
func (adminStore) Rotate(_ context.Context, c auth.Claims, _ string) (admin.HostCode, error) {
	return admin.HostCode{Code: "K7RXM2PQ"}, checkApp(c)
}
func (adminStore) Hosts(_ context.Context, c auth.Claims) ([]admin.Host, error) { return nil, check(c) }
func (adminStore) SetNote(_ context.Context, c auth.Claims, _ string, _ *string) (admin.Host, error) {
	return admin.Host{}, check(c)
}
func (adminStore) Remove(_ context.Context, c auth.Claims, _ string) error { return check(c) }
func (adminStore) CleanupRuns(_ context.Context, c auth.Claims) ([]admin.CleanupRun, error) {
	return nil, check(c)
}
func (adminStore) MarkQA(_ context.Context, c auth.Claims, _ []admin.QAAccount) error {
	return check(c)
}
func (adminStore) CleanupQA(_ context.Context, c auth.Claims, _ int, _ bool) ([]admin.QACleanupItem, error) {
	return nil, check(c)
}
func (adminStore) AppAdmins(_ context.Context, c auth.Claims) ([]admin.AppAdmin, error) {
	return nil, checkGrantor(c)
}
func (adminStore) LookupAccount(_ context.Context, c auth.Claims, _ string) (admin.Candidate, error) {
	return admin.Candidate{UserID: nonAdminID}, checkGrantor(c)
}
func (adminStore) GrantAppAdmin(_ context.Context, c auth.Claims, _, _ string) (admin.AppAdmin, bool, error) {
	return admin.AppAdmin{UserID: nonAdminID}, false, checkGrantor(c)
}
func (adminStore) RevokeAppAdmin(_ context.Context, c auth.Claims, _ string) (bool, error) {
	return true, checkGrantor(c)
}

const noticeID = "66666666-6666-4666-8666-666666666666"

type noticeStore struct{ notices.Store }

func noticeCheck(c auth.Claims) error {
	if check(c) != nil {
		return notices.ErrNotFound
	}
	return nil
}

var notice = notices.Notice{ID: noticeID, Kind: "incident", CreatedBy: adminID}

func (noticeStore) AdminList(_ context.Context, c auth.Claims, _ int) ([]notices.Notice, error) {
	return []notices.Notice{notice}, noticeCheck(c)
}
func (noticeStore) Post(_ context.Context, c auth.Claims, _ notices.Input) (notices.Notice, error) {
	return notice, noticeCheck(c)
}
func (noticeStore) Edit(_ context.Context, c auth.Claims, _ string, _ []byte) (notices.Notice, error) {
	return notice, noticeCheck(c)
}
func (noticeStore) Resolve(_ context.Context, c auth.Claims, _, _ string) (notices.Notice, error) {
	return notice, noticeCheck(c)
}
func (noticeStore) SetSync(_ context.Context, c auth.Claims, _, _, _ string, _ *string) (notices.Notice, error) {
	return notice, noticeCheck(c)
}

type staffStore struct{}

func staffCheck(c auth.Claims) error {
	if check(c) != nil {
		return staffaccess.ErrNotFound
	}
	return nil
}
func (staffStore) Grant(_ context.Context, c auth.Claims, s staffaccess.Subject, _ string, _ int) (staffaccess.Grant, error) {
	return staffaccess.Grant{ID: noticeID, Subject: s}, staffCheck(c)
}
func (staffStore) Read(_ context.Context, c auth.Claims, _ string) (json.RawMessage, error) {
	return json.RawMessage(`{"kind":"user"}`), staffCheck(c)
}
func (staffStore) Revoke(_ context.Context, c auth.Claims, _ string) (staffaccess.Subject, error) {
	return staffaccess.Subject{Type: "user", ID: nonAdminID}, staffCheck(c)
}
func (staffStore) Audit(_ context.Context, c auth.Claims, _ staffaccess.AuditFilter) ([]staffaccess.AuditEntry, error) {
	return nil, staffCheck(c)
}

func app() http.Handler {
	return handler(routes{admin: admin.Handler{Store: adminStore{}},
		notices: notices.Handler{Store: noticeStore{}, StatusPage: notices.NoopStatusPage{}},
		staff:   staffaccess.Handler{Store: staffStore{}}, limits: newLimits()}, tokens{}, []string{"http://localhost:5174"})
}

func do(h http.Handler, method, path, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// Every admin operation and the tokens it answers. TestEveryAdminRouteHasALevel fails for one
// that isn't here.
var (
	anyAdmin   = []string{"app", "admin", "grantor"}
	fullAdmins = []string{"admin", "grantor"}
	grantors   = []string{"grantor"}
)

var adminCalls = []struct {
	method, path, body string
	allowed            []string
}{
	{"GET", "/v1/admin/host-code", "", anyAdmin},
	{"POST", "/v1/admin/host-code/rotate", `{"expectedCode":"K7RXM2PQ"}`, anyAdmin},
	{"GET", "/v1/admin/hosts", "", fullAdmins},
	{"PATCH", "/v1/admin/hosts/" + nonAdminID, `{"note":"x"}`, fullAdmins},
	{"DELETE", "/v1/admin/hosts/" + nonAdminID, "", fullAdmins},
	{"GET", "/v1/admin/cleanup-runs", "", fullAdmins},
	{"POST", "/v1/admin/qa-accounts", `{"accounts":[{"userId":"22222222-2222-4222-8222-222222222222","role":"contestant","label":"QA 1"}]}`, fullAdmins},
	{"POST", "/v1/admin/qa-cleanup", `{"olderThanHours":0,"dryRun":true}`, fullAdmins},
	{"GET", "/v1/admin/notices", "", fullAdmins},
	{"POST", "/v1/admin/notices", `{"kind":"incident","title":"x","body":"x"}`, fullAdmins},
	{"PATCH", "/v1/admin/notices/" + noticeID, `{"title":"x"}`, fullAdmins},
	{"POST", "/v1/admin/notices/" + noticeID + "/resolve", `{"resolution":"x"}`, fullAdmins},
	{"POST", "/v1/admin/notices/" + noticeID + "/sync", "", fullAdmins},
	{"POST", "/v1/admin/staff-access", `{"subjectType":"user","subjectId":"` + nonAdminID + `","reason":"x"}`, fullAdmins},
	{"GET", "/v1/admin/staff-access/" + noticeID, "", fullAdmins},
	{"DELETE", "/v1/admin/staff-access/" + noticeID, "", fullAdmins},
	{"GET", "/v1/admin/audit", "", fullAdmins},
	{"GET", "/v1/admin/app-admins", "", grantors},
	{"POST", "/v1/admin/app-admins", `{"userId":"` + nonAdminID + `","email":"sam@example.com"}`, grantors},
	{"POST", "/v1/admin/app-admins/lookup", `{"email":"sam@example.com"}`, grantors},
	{"DELETE", "/v1/admin/app-admins/" + nonAdminID, "", grantors},
}

func TestEveryAdminRouteHasALevel(t *testing.T) {
	doc, err := openapi3.NewLoader().LoadFromFile("../../internal/contracts/openapi30.gen.yaml")
	if err != nil {
		t.Fatal(err)
	}
	doc.Servers = nil
	router, err := gorillamux.NewRouter(doc)
	if err != nil {
		t.Fatal(err)
	}
	classified := map[string]bool{}
	for _, c := range adminCalls {
		route, _, err := router.FindRoute(httptest.NewRequest(c.method, c.path, nil))
		if err != nil {
			t.Fatalf("%s %s is not in the contract: %v", c.method, c.path, err)
		}
		classified[c.method+" "+route.Path] = true
	}
	for path, item := range doc.Paths.Map() {
		for method := range item.Operations() {
			if strings.HasPrefix(path, "/v1/admin/") && !classified[method+" "+path] {
				t.Errorf("%s %s has no level in adminCalls", method, path)
			}
		}
	}
}

// Everyone a route isn't for gets exactly what an unknown path gets: same status, type, and body.
func TestAdminDenialsLookLikeAMissingPage(t *testing.T) {
	missing := do(app(), "GET", "/v1/no-such-page", "member", "")
	if missing.Code != http.StatusNotFound {
		t.Fatalf("unknown path → %d", missing.Code)
	}
	for _, token := range []string{"", "bad", "guest", "member", "app", "admin"} {
		for _, c := range adminCalls {
			if slices.Contains(c.allowed, token) {
				continue
			}
			rec := do(app(), c.method, c.path, token, c.body) // a fresh limiter per call
			if rec.Code != missing.Code || rec.Header().Get("Content-Type") != missing.Header().Get("Content-Type") ||
				!bytes.Equal(rec.Body.Bytes(), missing.Body.Bytes()) {
				t.Errorf("token %q %s %s → %d %s, want the unknown-path response %s",
					token, c.method, c.path, rec.Code, rec.Body, missing.Body)
			}
		}
	}
}

func TestAdminSucceeds(t *testing.T) {
	for _, c := range adminCalls {
		for _, token := range c.allowed {
			if rec := do(app(), c.method, c.path, token, c.body); rec.Code >= 300 {
				t.Errorf("%s %s %s → %d %s", token, c.method, c.path, rec.Code, rec.Body)
			}
		}
	}
}

// Opening Admin, opening App admins, and adding two people in a minute fits the limits;
// guessing emails doesn't.
func TestAppAdminRateLimits(t *testing.T) {
	h := app()
	lookup := func() int {
		return do(h, "POST", "/v1/admin/app-admins/lookup", "grantor", `{"email":"sam@example.com"}`).Code
	}
	grant := func() int {
		return do(h, "POST", "/v1/admin/app-admins", "grantor", `{"userId":"`+nonAdminID+`","email":"sam@example.com"}`).Code
	}
	codes := []int{do(h, "GET", "/v1/admin/host-code", "grantor", "").Code, do(h, "GET", "/v1/admin/app-admins", "grantor", "").Code,
		lookup(), grant(), lookup(), grant()}
	for i, code := range codes {
		if code != http.StatusOK {
			t.Errorf("call %d → %d", i+1, code)
		}
	}
	for range 3 {
		lookup()
	}
	if code := lookup(); code != http.StatusTooManyRequests {
		t.Errorf("6th lookup → %d", code)
	}
	if code := do(h, "GET", "/v1/admin/host-code", "grantor", "").Code; code != http.StatusOK {
		t.Errorf("lookups used up the host code's limit: %d", code)
	}

	// Missing and bad tokens share the admin bucket on these paths too.
	h = app()
	for range 5 {
		do(h, "GET", "/v1/admin/app-admins", "bad", "")
	}
	for _, path := range []string{"/v1/admin/app-admins/lookup", "/v1/admin/hosts"} {
		if rec := do(h, "POST", path, "", ""); rec.Code != http.StatusTooManyRequests {
			t.Errorf("unauthenticated %s → %d", path, rec.Code)
		}
	}
}

// Other routes keep answering 401 without a token.
func TestOtherRoutesStill401(t *testing.T) {
	if rec := do(app(), "GET", "/v1/host-access", "", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("→ %d", rec.Code)
	}
}

func TestAdminRateLimit(t *testing.T) {
	for _, token := range []string{"admin", "", "bad"} {
		h := app()
		for i := range 5 {
			if rec := do(h, "GET", "/v1/admin/hosts", token, ""); rec.Code == http.StatusTooManyRequests {
				t.Fatalf("token %q: limited after %d calls", token, i)
			}
		}
		rec := do(h, "GET", "/v1/admin/hosts", token, "")
		if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
			t.Errorf("token %q: 6th call → %d, Retry-After %q", token, rec.Code, rec.Header().Get("Retry-After"))
		}
	}
	// Missing and bad tokens share one bucket; an admin's own bucket is separate.
	h := app()
	for range 5 {
		do(h, "GET", "/v1/admin/hosts", "bad", "")
	}
	if rec := do(h, "GET", "/v1/admin/hosts", "", ""); rec.Code != http.StatusTooManyRequests {
		t.Errorf("unauthenticated attempts should share a bucket: %d", rec.Code)
	}
	if rec := do(h, "GET", "/v1/admin/hosts", "admin", ""); rec.Code != http.StatusOK {
		t.Errorf("admin limited by others: %d", rec.Code)
	}
}
