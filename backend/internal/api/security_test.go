package api

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/config"
)

func TestPerimeter(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	var logs bytes.Buffer
	a := API{Config: config.Config{Origins: []string{"https://frontend.example"}, PublicURL: "https://api.example", Env: "production", IP: 100, AuthIP: 100, UserRate: 100, BodyBytes: 128, Operation: time.Second}, Log: slog.New(slog.NewJSONHandler(&logs, nil)), Sessions: auth.Sessions{Tokens: auth.Tokens{Clock: time.Now}}}
	r, err := a.Router()
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, path, origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		req.Header.Set("Access-Control-Request-Method", "POST")
		req.Header.Set("Access-Control-Request-Headers", "content-type,x-csrf-token")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	preflight := call("OPTIONS", "/api/v1/notebooks", "https://frontend.example")
	if preflight.Code != 204 || preflight.Header().Get("Access-Control-Allow-Origin") != "https://frontend.example" || preflight.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatal("credentialed preflight failed")
	}
	if rec := call("OPTIONS", "/api/v1/notebooks", "https://evil.example"); rec.Code != 403 || rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("untrusted origin allowed")
	}
	if rec := call("GET", "/api/v1/notebooks?secret=dont-log", ""); rec.Code != 401 || rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Strict-Transport-Security") == "" {
		t.Fatal("protected route or headers failed")
	}
	if rec := call("POST", "/api/v1/auth/logout", ""); rec.Code != 403 {
		t.Fatal("CSRF origin required")
	}
	if rec := call("GET", "/api/v1/auth/google/callback?code=dont-log&state=bad", ""); rec.Code != 400 {
		t.Fatal("bad state accepted")
	}
	if rec := call("dont-log", "/health", ""); rec.Code != 405 {
		t.Fatal("unexpected method accepted")
	}
	if strings.Contains(logs.String(), "dont-log") {
		t.Fatal("request query leaked to log")
	}
	a.Config.IP = 1
	r, err = a.Router()
	if err != nil {
		t.Fatal(err)
	}
	if call("GET", "/health", "").Code != 200 {
		t.Fatal("first request rejected")
	}
	limited := call("GET", "/health", "")
	if limited.Code != 429 || limited.Header().Get("Retry-After") == "" {
		t.Fatal("rate limit failed")
	}
}

func TestStrictBodyAndCryptoBounds(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	a := API{Config: config.Config{CipherBytes: 100, BodyBytes: 128, Operation: time.Second}}
	r := gin.New()
	r.Use(a.limits)
	r.POST("/", func(c *gin.Context) {
		var input updateNoteInput
		if decodeBody(c, &input) && a.noteOK(c, input.noteInput) {
			c.Status(204)
		}
	})
	for _, test := range []struct {
		body   string
		status int
	}{
		{`{"expectedRevision":1,"ciphertext":"AAAAAAAAAAAAAAAAAAAAAAA=","nonce":"AAAAAAAAAAAAAAAA","cryptoVersion":1}`, 204},
		{`{"ciphertext":{"$ne":null}}`, 400},
		{`{"ciphertext":"AAAA","title":"plaintext"}`, 400},
		{`{"nonce":"first","nonce":"second"}`, 400},
		{`{"Nonce":"wrong case"}`, 400},
		{`{"cryptoVersion":2}`, 400},
		{`{"cryptoVersion":1,"nonce":"invalid","ciphertext":"AAAA"}`, 400},
		{`{"cryptoVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"AAAA"}`, 400},
		{`{"cryptoVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"????"}`, 400},
		{strings.Repeat(" ", 129), 413},
	} {
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(test.body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != test.status {
			t.Errorf("input %q: status %d, want %d (%s)", test.body, rec.Code, test.status, rec.Body)
		}
	}
}
