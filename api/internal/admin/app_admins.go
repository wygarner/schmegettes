package admin

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"schmegettes/api/internal/contracts"
	"schmegettes/api/internal/server"
	"schmegettes/golib/auth"
)

// App admins: accounts that can use the host code in the app and nothing else. Only a grantor
// can list, look up, add, or remove them; the private.admin_* functions check that before
// anything else (docs/product-docs/features/private-access/feature-brief.md).

var (
	ErrNoAccount      = errors.New("no account")
	ErrAlreadyAdmin   = errors.New("already an admin")
	ErrAccountChanged = errors.New("account changed")
)

type AppAdmin struct {
	UserID      string
	Name        *string
	Email       string
	AddedAt     time.Time
	AddedBy     *string // nil when that account was deleted
	AddedByName *string
}

// Candidate is the account a grantor checks before granting.
type Candidate struct {
	UserID    string
	Name      *string
	Email     string
	CreatedAt time.Time
}

func (s PGStore) AppAdmins(ctx context.Context, claims auth.Claims) ([]AppAdmin, error) {
	result := []AppAdmin{}
	err := s.DB.AsUser(ctx, claims, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx,
			"select user_id::text, name, email, added_at, added_by::text, added_by_name from private.admin_app_admins()")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var a AppAdmin
			if err := rows.Scan(&a.UserID, &a.Name, &a.Email, &a.AddedAt, &a.AddedBy, &a.AddedByName); err != nil {
				return err
			}
			result = append(result, a)
		}
		return rows.Err()
	})
	return result, mapError(err)
}

func (s PGStore) LookupAccount(ctx context.Context, claims auth.Claims, email string) (Candidate, error) {
	var status string
	var userID, name, found *string
	var createdAt *time.Time
	err := s.DB.AsUser(ctx, claims, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, "select status, user_id::text, name, email, created_at from private.admin_lookup_account($1)", pgText(email)).
			Scan(&status, &userID, &name, &found, &createdAt)
	})
	if err != nil {
		return Candidate{}, mapError(err)
	}
	if err := statusError(status); err != nil {
		return Candidate{}, err
	}
	if userID == nil || found == nil || createdAt == nil {
		return Candidate{}, fmt.Errorf("account lookup: status %q without an account", status)
	}
	return Candidate{UserID: *userID, Name: name, Email: *found, CreatedAt: *createdAt}, nil
}

func (s PGStore) GrantAppAdmin(ctx context.Context, claims auth.Claims, userID, email string) (AppAdmin, bool, error) {
	var status string
	var id, found *string
	var addedAt *time.Time
	var a AppAdmin
	err := s.DB.AsUser(ctx, claims, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, "select status, user_id::text, name, email, added_at, added_by::text, added_by_name "+
			"from private.admin_grant_app_admin($1::uuid, $2)", userID, pgText(email)).
			Scan(&status, &id, &a.Name, &found, &addedAt, &a.AddedBy, &a.AddedByName)
	})
	if err != nil {
		return AppAdmin{}, false, mapError(err)
	}
	if err := statusError(status); err != nil {
		return AppAdmin{}, false, err
	}
	if id == nil || found == nil || addedAt == nil {
		return AppAdmin{}, false, fmt.Errorf("app admin grant: status %q without an account", status)
	}
	a.UserID, a.Email, a.AddedAt = *id, *found, *addedAt
	return a, status == "added", nil
}

func (s PGStore) RevokeAppAdmin(ctx context.Context, claims auth.Claims, userID string) (bool, error) {
	var removed bool
	err := s.DB.AsUser(ctx, claims, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, "select private.admin_revoke_app_admin($1::uuid)", userID).Scan(&removed)
	})
	return removed, mapError(err)
}

// pgText drops NUL bytes: Postgres refuses them before the function can check the caller.
func pgText(s string) string { return strings.ReplaceAll(s, "\x00", "") }

func statusError(status string) error {
	switch status {
	case "ok", "added", "existing":
		return nil
	case "no-account":
		return ErrNoAccount
	case "already-admin":
		return ErrAlreadyAdmin
	case "changed":
		return ErrAccountChanged
	}
	return fmt.Errorf("unknown app admin status %q", status)
}

func (h Handler) AppAdmins(w http.ResponseWriter, r *http.Request) {
	admins, err := h.Store.AppAdmins(r.Context(), server.Claims(r.Context()))
	if h.handleError(w, r, "app admin list failed", err) {
		return
	}
	result := make([]contracts.AppAdmin, 0, len(admins))
	for _, a := range admins {
		result = append(result, contractAppAdmin(a))
	}
	server.JSON(w, http.StatusOK, struct {
		AppAdmins []contracts.AppAdmin `json:"appAdmins"`
	}{AppAdmins: result})
}

// LookupAccount and GrantAppAdmin pass the email on as received: the database checks the
// caller first, so a non-grantor gets the missing page whatever the email is.
func (h Handler) LookupAccount(w http.ResponseWriter, r *http.Request) {
	var body contracts.PostV1AdminAppAdminsLookupJSONBody
	if !server.DecodeJSON(w, r, &body) {
		return
	}
	c, err := h.Store.LookupAccount(r.Context(), server.Claims(r.Context()), body.Email)
	if h.handleError(w, r, "app admin lookup failed", err) {
		return
	}
	server.JSON(w, http.StatusOK, contracts.AppAdminCandidate{UserId: parseUUID(c.UserID), Name: c.Name,
		Email: c.Email, CreatedAt: c.CreatedAt.UTC()})
}

func (h Handler) GrantAppAdmin(w http.ResponseWriter, r *http.Request) {
	var body contracts.PostV1AdminAppAdminsJSONBody
	if !server.DecodeJSON(w, r, &body) {
		return
	}
	a, added, err := h.Store.GrantAppAdmin(r.Context(), server.Claims(r.Context()), body.UserId.String(), body.Email)
	if h.handleError(w, r, "app admin grant failed", err) {
		return
	}
	if added {
		// A security event: an alert matches this message (logging-conventions.md).
		slog.WarnContext(r.Context(), "app admin added", "request_id", server.RequestID(r.Context()),
			"user_id", server.Claims(r.Context()).UserID, "target_user_id", a.UserID)
	}
	server.JSON(w, http.StatusOK, contractAppAdmin(a))
}

func (h Handler) RevokeAppAdmin(w http.ResponseWriter, r *http.Request, userID openapi_types.UUID) {
	removed, err := h.Store.RevokeAppAdmin(r.Context(), server.Claims(r.Context()), userID.String())
	if h.handleError(w, r, "app admin removal failed", err) {
		return
	}
	if removed {
		slog.InfoContext(r.Context(), "app admin removed", "request_id", server.RequestID(r.Context()),
			"user_id", server.Claims(r.Context()).UserID, "target_user_id", userID.String())
	}
	w.WriteHeader(http.StatusNoContent)
}

func contractAppAdmin(a AppAdmin) contracts.AppAdmin {
	out := contracts.AppAdmin{UserId: parseUUID(a.UserID), Name: a.Name, Email: a.Email, AddedAt: a.AddedAt.UTC()}
	if a.AddedBy != nil {
		out.AddedBy = &struct {
			Name *string `json:"name"`
		}{Name: a.AddedByName}
	}
	return out
}

func parseUUID(s string) openapi_types.UUID {
	var id openapi_types.UUID
	_ = id.UnmarshalText([]byte(s)) // the database returns uuids
	return id
}
