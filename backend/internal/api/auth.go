package api

import (
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

const (
	accessCookie  = "safevault_access"
	refreshCookie = "safevault_refresh"
	authPath      = base + "/auth"
	callbackPath  = authPath + "/google/callback"
)

func readCookie(c *gin.Context, name string) string {
	value, err := c.Request.Cookie(name)
	if err != nil {
		return ""
	}
	return value.Value
}
func (a API) cookie(c *gin.Context, name, path, value string, until time.Time) {
	age := -1
	if value != "" {
		age = int(until.Sub(a.Sessions.Tokens.Clock()) / time.Second)
		if age < 1 {
			age = -1
		}
	}
	expiry := until
	if age < 0 {
		expiry = time.Unix(1, 0)
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: name, Path: path, Value: value, Expires: expiry, MaxAge: age, HttpOnly: true, Secure: a.Config.Secure, SameSite: http.SameSiteLaxMode})
}
func (a API) setCredentials(c *gin.Context, creds auth.Credentials) {
	a.cookie(c, accessCookie, base, creds.Access, creds.AccessEnd)
	a.cookie(c, refreshCookie, authPath, creds.Refresh, creds.RefreshEnd)
}
func (a API) clear(c *gin.Context) { a.setCredentials(c, auth.Credentials{}) }

func (a API) begin(c *gin.Context) {
	location, state, browser, err := a.Google.Begin(c.Request.Context())
	if err != nil {
		apiError(c, err, "")
		return
	}
	a.cookie(c, "safevault_oauth_"+state, callbackPath, browser, a.Sessions.Tokens.Clock().Add(a.Config.OAuthTTL))
	c.Redirect(302, location)
}
func (a API) callback(c *gin.Context) {
	state := c.Query("state")
	if !auth.ValidOpaque(state) {
		apiError(c, auth.ErrOAuthState, "")
		return
	}
	name := "safevault_oauth_" + state
	browser := readCookie(c, name)
	a.cookie(c, name, callbackPath, "", time.Time{})
	code := c.Query("code")
	if c.Query("error") != "" {
		code = ""
	}
	profile, err := a.Google.Complete(c.Request.Context(), state, browser, code)
	if err != nil {
		apiError(c, err, "")
		return
	}
	creds, err := a.Sessions.Start(c.Request.Context(), profile, c.Request.UserAgent())
	if err != nil {
		apiError(c, err, "")
		return
	}
	a.setCredentials(c, creds)
	c.Redirect(302, a.Config.FrontendURL+"/dashboard")
}

func (a API) browserSession(c *gin.Context) (database.Session, error) {
	ctx := c.Request.Context()
	row, err := a.Sessions.Authenticate(ctx, readCookie(c, accessCookie))
	if err == nil {
		return row, nil
	}
	if !(errors.Is(err, auth.ErrToken) || errors.Is(err, auth.ErrTokenExpired)) {
		return row, err
	}
	raw := readCookie(c, refreshCookie)
	if !auth.ValidOpaque(raw) {
		return database.Session{}, err
	}
	return a.Store.FromRefresh(ctx, auth.Hash(raw), a.Sessions.Tokens.Clock())
}
func (a API) csrf(c *gin.Context) {
	row, err := a.browserSession(c)
	if err != nil {
		apiError(c, err, "")
		return
	}
	if !a.users.check(c, row.UserID.Hex()) {
		return
	}
	success(c, 200, "", gin.H{"csrfToken": a.Sessions.Tokens.CSRF(row.ID)})
}
func (a API) me(c *gin.Context) {
	user, err := a.Store.User(c.Request.Context(), session(c).UserID)
	if err != nil {
		apiError(c, err, "")
		return
	}
	success(c, 200, "", user)
}
func (a API) refresh(c *gin.Context) {
	if !a.allowedOrigin(c.GetHeader("Origin")) {
		csrfFailed(c)
		return
	}
	raw := readCookie(c, refreshCookie)
	if !auth.ValidOpaque(raw) {
		a.clear(c)
		apiError(c, database.ErrRefresh, "")
		return
	}
	sid, err := a.Store.RefreshSession(c.Request.Context(), auth.Hash(raw), a.Sessions.Tokens.Clock())
	if err != nil {
		if errors.Is(err, database.ErrRefresh) {
			a.clear(c)
		}
		apiError(c, err, "")
		return
	}
	if !a.requireCSRF(c, sid) {
		return
	}
	creds, err := a.Sessions.Refresh(c.Request.Context(), raw)
	if err != nil {
		if errors.Is(err, database.ErrReuse) || errors.Is(err, database.ErrExpired) || errors.Is(err, database.ErrRevoked) || errors.Is(err, database.ErrRefresh) || errors.Is(err, database.ErrNotFound) {
			a.clear(c)
		}
		apiError(c, err, "")
		return
	}
	a.setCredentials(c, creds)
	c.Status(204)
}
func (a API) logout(all bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !a.allowedOrigin(c.GetHeader("Origin")) {
			csrfFailed(c)
			return
		}
		row, err := a.browserSession(c)
		if err != nil {
			apiError(c, err, "")
			return
		}
		if !a.requireCSRF(c, row.ID) {
			return
		}
		id := row.ID
		if all {
			id = ""
		}
		if err = a.Store.Revoke(c.Request.Context(), row.UserID, id, a.Sessions.Tokens.Clock()); err != nil {
			apiError(c, err, "")
			return
		}
		a.clear(c)
		c.Status(204)
	}
}
func (a API) revokeSession(c *gin.Context) {
	id := c.Param("sessionId")
	if !auth.ValidUUID(id) {
		invalid(c)
		return
	}
	row := session(c)
	if err := a.Store.Revoke(c.Request.Context(), row.UserID, id, a.Sessions.Tokens.Clock()); err != nil {
		apiError(c, err, "Session")
		return
	}
	if row.ID == id {
		a.clear(c)
	}
	c.Status(204)
}
