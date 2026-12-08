package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/config"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

const base = "/api/v1"

type API struct {
	Config   config.Config
	Store    *database.Store
	Google   auth.Google
	Sessions auth.Sessions
	Log      *slog.Logger
	users    *limiter
}

func (a API) Router() (*gin.Engine, error) {
	r := gin.New()
	a.users = &limiter{max: a.Config.UserRate, windows: make(map[string]window)}
	if err := r.SetTrustedProxies(a.Config.TrustedProxies); err != nil {
		return nil, err
	}
	r.RedirectTrailingSlash = false
	r.HandleMethodNotAllowed = true
	r.Use(a.request, a.recover, a.cors, a.ipLimit(), a.limits)
	r.NoRoute(func(c *gin.Context) { fail(c, 404, "INVALID_REQUEST", "Endpoint not found") })
	r.NoMethod(func(c *gin.Context) { fail(c, 405, "INVALID_REQUEST", "Method not allowed") })
	r.GET("/health", func(c *gin.Context) { success(c, 200, "", gin.H{"status": "ok"}) })
	r.GET("/ready", func(c *gin.Context) {
		if err := a.Store.Ready(c.Request.Context()); err != nil {
			fail(c, 503, "SERVICE_UNAVAILABLE", "Database unavailable")
			return
		}
		success(c, 200, "", gin.H{"status": "ready"})
	})
	authRoutes := r.Group(base+"/auth", a.authLimit())
	authRoutes.GET("/google", a.begin)
	authRoutes.GET("/google/callback", a.callback)
	authRoutes.GET("/csrf", a.csrf)
	authRoutes.GET("/me", a.authenticate, a.userLimit, a.me)
	authRoutes.POST("/refresh", a.refresh)
	authRoutes.POST("/logout", a.logout(false))
	authRoutes.POST("/logout-all", a.logout(true))
	protected := r.Group(base, a.authenticate, a.userLimit, a.csrfWrite)
	protected.GET("/sessions", a.listSessions)
	protected.DELETE("/sessions/:sessionId", a.revokeSession)
	notebooks := protected.Group("/notebooks")
	notebooks.GET("", a.listNotebooks)
	notebooks.POST("", a.createNotebook)
	notebook := notebooks.Group("/:notebookId", idParam("notebookId"))
	notebook.GET("", a.getNotebook)
	notebook.PATCH("", a.updateNotebook)
	notebook.DELETE("", a.deleteNotebook)
	notebook.PUT("/key", a.replaceKey)
	notes := notebook.Group("/notes")
	notes.GET("", a.listNotes)
	notes.POST("", a.createNote)
	note := notes.Group("/:noteId", idParam("noteId"))
	note.GET("", a.getNote)
	note.PUT("", a.updateNote)
	note.DELETE("", a.deleteNote)
	return r, nil
}

func success(c *gin.Context, status int, message string, data any) {
	out := gin.H{"success": true, "data": data}
	if message != "" {
		out["message"] = message
	}
	c.JSON(status, out)
}
func fail(c *gin.Context, status int, code, message string) {
	c.Set("classification", code)
	c.AbortWithStatusJSON(status, gin.H{"success": false, "error": gin.H{"code": code, "message": message}})
}
func invalid(c *gin.Context)    { fail(c, 400, "VALIDATION_ERROR", "Request validation failed") }
func csrfFailed(c *gin.Context) { fail(c, 403, "CSRF_VALIDATION_FAILED", "CSRF validation failed") }

func apiError(c *gin.Context, err error, resource string) {
	switch {
	case errors.Is(err, auth.ErrOAuthState):
		fail(c, 400, "INVALID_OAUTH_STATE", "OAuth transaction is invalid or expired")
	case errors.Is(err, auth.ErrOAuthProvider):
		fail(c, 401, "OAUTH_AUTHENTICATION_FAILED", "Google authentication failed")
	case errors.Is(err, auth.ErrToken):
		fail(c, 401, "UNAUTHORIZED", "Authentication required")
	case errors.Is(err, auth.ErrTokenExpired):
		fail(c, 401, "TOKEN_EXPIRED", "Access token expired")
	case errors.Is(err, database.ErrExpired):
		fail(c, 401, "SESSION_EXPIRED", "Session expired")
	case errors.Is(err, database.ErrRevoked):
		fail(c, 401, "SESSION_REVOKED", "Session revoked")
	case errors.Is(err, database.ErrRefresh):
		fail(c, 401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired")
	case errors.Is(err, database.ErrReuse):
		fail(c, 401, "REFRESH_TOKEN_REUSE", "Session revoked after refresh token reuse")
	case errors.Is(err, database.ErrNotFound):
		switch resource {
		case "Notebook":
			fail(c, 404, "NOTEBOOK_NOT_FOUND", "Notebook not found")
		case "Note":
			fail(c, 404, "NOTE_NOT_FOUND", "Note not found")
		case "Session":
			fail(c, 404, "SESSION_NOT_FOUND", "Session not found")
		default:
			fail(c, 401, "UNAUTHORIZED", "Authentication required")
		}
	case errors.Is(err, database.ErrConflict):
		fail(c, 409, "REVISION_CONFLICT", "Resource revision has changed")
	case errors.Is(err, database.ErrDuplicate):
		fail(c, 409, "RESOURCE_ALREADY_EXISTS", "Resource already exists")
	case errors.Is(err, database.ErrQuota):
		fail(c, 409, "VALIDATION_ERROR", "Resource limit reached")
	case errors.Is(err, context.DeadlineExceeded), errors.Is(c.Request.Context().Err(), context.DeadlineExceeded):
		fail(c, 503, "SERVICE_UNAVAILABLE", "Request deadline exceeded")
	default:
		fail(c, 500, "INTERNAL_SERVER_ERROR", http.StatusText(500))
	}
}
