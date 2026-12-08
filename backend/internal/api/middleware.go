package api

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

func (a API) request(c *gin.Context) {
	at := time.Now()
	id, err := uuid.NewRandom()
	if err != nil {
		fail(c, 500, "INTERNAL_SERVER_ERROR", "Request unavailable")
		return
	}
	c.Header("X-Request-ID", id.String())
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Frame-Options", "DENY")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	if a.Config.Env == "production" {
		c.Header("Strict-Transport-Security", "max-age=31536000")
	}
	c.Next()
	category, _ := c.Get("classification")
	method := c.Request.Method
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPatch, http.MethodPut, http.MethodDelete, http.MethodOptions:
	default:
		method = "OTHER"
	}
	a.Log.Info("http request", "request_id", id.String(), "method", method, "route", c.FullPath(), "status", c.Writer.Status(), "duration_ms", time.Since(at).Milliseconds(), "error_code", category)
}
func (a API) recover(c *gin.Context) {
	defer func() {
		if recover() != nil {
			if c.Writer.Written() {
				c.Set("classification", "INTERNAL_SERVER_ERROR")
				c.Abort()
				return
			}
			fail(c, 500, "INTERNAL_SERVER_ERROR", "Internal server error")
		}
	}()
	c.Next()
}
func (a API) allowedOrigin(origin string) bool {
	return origin != "" && (origin == a.Config.PublicURL || slices.Contains(a.Config.Origins, origin))
}
func (a API) cors(c *gin.Context) {
	origins := c.Request.Header.Values("Origin")
	c.Writer.Header().Add("Vary", "Origin")
	switch {
	case len(origins) == 1 && a.allowedOrigin(origins[0]):
		c.Header("Access-Control-Allow-Origin", origins[0])
		c.Header("Access-Control-Allow-Credentials", "true")
		c.Header("Access-Control-Expose-Headers", "X-Request-ID, Retry-After")
	case len(origins) > 0:
		csrfFailed(c)
		return
	}
	if c.Request.Method == http.MethodOptions && len(origins) == 1 {
		c.Writer.Header().Add("Vary", "Access-Control-Request-Method")
		c.Writer.Header().Add("Vary", "Access-Control-Request-Headers")
		if !slices.Contains([]string{"GET", "POST", "PATCH", "PUT", "DELETE"}, c.GetHeader("Access-Control-Request-Method")) {
			csrfFailed(c)
			return
		}
		for h := range strings.SplitSeq(c.GetHeader("Access-Control-Request-Headers"), ",") {
			switch strings.ToLower(strings.TrimSpace(h)) {
			case "", "content-type", "x-csrf-token":
			default:
				csrfFailed(c)
				return
			}
		}
		c.Header("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE")
		c.Header("Access-Control-Allow-Headers", "Content-Type, X-CSRF-Token")
		c.AbortWithStatus(204)
		return
	}
	c.Next()
}
func (a API) limits(c *gin.Context) {
	max := int64(a.Config.BodyBytes)
	if c.Request.ContentLength > max {
		payloadTooLarge(c)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, max)
	ctx, cancel := context.WithTimeout(c.Request.Context(), a.Config.Operation)
	defer cancel()
	c.Request = c.Request.WithContext(ctx)
	c.Next()
}

type window struct {
	until time.Time
	count int
}
type limiter struct {
	mu      sync.Mutex
	windows map[string]window
	sweep   time.Time
	max     int
}

func (l *limiter) allow(key string, now time.Time) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !now.Before(l.sweep) {
		for k, w := range l.windows {
			if !now.Before(w.until) {
				delete(l.windows, k)
			}
		}
		l.sweep = now.Add(time.Minute)
	}
	w, exists := l.windows[key]
	if !exists && len(l.windows) >= 65536 {
		return false, 60
	}
	if !now.Before(w.until) {
		w = window{until: now.Add(time.Minute)}
	}
	if w.count >= l.max {
		return false, max(1, int((w.until.Sub(now)+time.Second-1)/time.Second))
	}
	w.count++
	l.windows[key] = w
	return true, 0
}
func rate(maxRequests int, key func(*gin.Context) string) gin.HandlerFunc {
	l := limiter{max: maxRequests, windows: make(map[string]window)}
	return func(c *gin.Context) {
		if l.check(c, key(c)) {
			c.Next()
		}
	}
}
func (l *limiter) check(c *gin.Context, key string) bool {
	ok, retry := l.allow(key, time.Now())
	if !ok {
		c.Header("Retry-After", strconv.Itoa(retry))
		fail(c, 429, "RATE_LIMIT_EXCEEDED", "Request rate limit exceeded")
	}
	return ok
}
func (a API) ipLimit() gin.HandlerFunc   { return rate(a.Config.IP, (*gin.Context).ClientIP) }
func (a API) authLimit() gin.HandlerFunc { return rate(a.Config.AuthIP, (*gin.Context).ClientIP) }
func (a API) userLimit(c *gin.Context) {
	if a.users.check(c, session(c).UserID.Hex()) {
		c.Next()
	}
}

func session(c *gin.Context) database.Session { return c.MustGet("session").(database.Session) }
func (a API) authenticate(c *gin.Context) {
	row, err := a.Sessions.Authenticate(c.Request.Context(), readCookie(c, accessCookie))
	if err != nil {
		apiError(c, err, "")
		return
	}
	c.Set("session", row)
	c.Next()
}
func (a API) requireCSRF(c *gin.Context, sid string) bool {
	values := c.Request.Header.Values("X-CSRF-Token")
	if !a.allowedOrigin(c.GetHeader("Origin")) || len(values) != 1 || !a.Sessions.Tokens.CheckCSRF(sid, values[0]) {
		csrfFailed(c)
		return false
	}
	return true
}
func (a API) csrfWrite(c *gin.Context) {
	switch c.Request.Method {
	case http.MethodGet, http.MethodHead:
		c.Next()
	default:
		if a.requireCSRF(c, session(c).ID) {
			c.Next()
		}
	}
}
