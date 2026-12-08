package integration

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/harshitk1607/SafeVault-backend/internal/api"
	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/config"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
	"go.mongodb.org/mongo-driver/v2/bson"
)

const origin = "https://frontend.example"

type fixture struct {
	db       *database.Store
	sessions auth.Sessions
	router   http.Handler
	clock    *time.Time
}

func setup(t *testing.T) fixture {
	t.Helper()
	uri := os.Getenv("SAFEVAULT_TEST_MONGODB_URI")
	if uri == "" {
		t.Skip("SAFEVAULT_TEST_MONGODB_URI is required for replica-set tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	db, err := database.Open(ctx, uri, "safevault_test_"+strings.ReplaceAll(uuid.NewString(), "-", ""), 10*time.Second)
	if err != nil {
		t.Fatalf("open test replica set: %v", err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := db.DB.Drop(cleanup); err != nil {
			t.Errorf("drop isolated database: %v", err)
		}
		if err := db.Client.Disconnect(cleanup); err != nil {
			t.Errorf("disconnect: %v", err)
		}
	})
	if err = db.Indexes(ctx); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	tokens := auth.Tokens{Signing: bytes.Repeat([]byte{1}, 32), CSRFKey: bytes.Repeat([]byte{2}, 32), Issuer: "safevault-api", Audience: "safevault-api", AccessTTL: 5 * time.Minute, Clock: func() time.Time { return now }}
	sessions := auth.Sessions{Store: db, Tokens: tokens, RefreshTTL: 15 * time.Minute, MaxAge: 8 * time.Hour}
	gin.SetMode(gin.ReleaseMode)
	router, err := (api.API{Config: config.Config{Env: "production", PublicURL: "https://api.example", Origins: []string{origin}, Secure: true, Operation: 8 * time.Second, BodyBytes: 2097152, CipherBytes: 1048576, Notebooks: 2, Notes: 2, Page: 20, MaxPage: 100, IP: 1000, AuthIP: 1000, UserRate: 1000}, Store: db, Sessions: sessions, Log: slog.New(slog.NewJSONHandler(io.Discard, nil))}).Router()
	if err != nil {
		t.Fatal(err)
	}
	return fixture{db: db, sessions: sessions, router: router, clock: &now}
}

type identity struct {
	access, refresh, csrf string
	claims                auth.Claims
}

func (f fixture) login(t *testing.T, subject, email string) identity {
	t.Helper()
	creds, err := f.sessions.Start(context.Background(), database.User{Sub: subject, Email: email}, "fixture agent")
	if err != nil {
		t.Fatal(err)
	}
	claims, err := f.sessions.Tokens.Verify(creds.Access)
	if err != nil {
		t.Fatal(err)
	}
	return identity{creds.Access, creds.Refresh, f.sessions.Tokens.CSRF(claims.SID), claims}
}
func (f fixture) request(method, path, body string, id identity, csrf bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "https://api.example"+path, strings.NewReader(body))
	req.Header.Set("Origin", origin)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if id.access != "" {
		req.AddCookie(&http.Cookie{Name: "safevault_access", Value: id.access})
	}
	if id.refresh != "" {
		req.AddCookie(&http.Cookie{Name: "safevault_refresh", Value: id.refresh})
	}
	if csrf {
		req.Header.Set("X-CSRF-Token", id.csrf)
	}
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}
func status(t *testing.T, rec *httptest.ResponseRecorder, code int, contains ...string) {
	t.Helper()
	if rec.Code != code {
		t.Fatalf("status=%d wanted=%d: %s", rec.Code, code, rec.Body)
	}
	for _, want := range contains {
		if !strings.Contains(rec.Body.String(), want) {
			t.Fatalf("missing %q from %s", want, rec.Body)
		}
	}
}
func getData(t *testing.T, rec *httptest.ResponseRecorder, dst any) {
	t.Helper()
	var response struct{ Data json.RawMessage }
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(response.Data, dst); err != nil {
		t.Fatal(err)
	}
}

func TestRefreshLifecycleAndRevocation(t *testing.T) {
	f := setup(t)
	base := *f.clock
	old := f.login(t, "sub", "old@example.test")
	other := f.login(t, "sub", "new@example.test")
	if old.claims.Subject != other.claims.Subject {
		t.Fatal("Google sub did not preserve user identity")
	}
	status(t, f.request("GET", "/api/v1/auth/me", "", old, false), 200, "new@example.test")
	*f.clock = base.Add(6 * time.Minute)
	status(t, f.request("GET", "/api/v1/auth/me", "", old, false), 401, "TOKEN_EXPIRED")
	status(t, f.request("GET", "/api/v1/auth/csrf", "", old, false), 200, old.csrf)
	status(t, f.request("GET", "/api/v1/auth/csrf", "", identity{refresh: old.refresh}, false), 200, old.csrf)
	status(t, f.request("POST", "/api/v1/auth/refresh", "", old, false), 403, "CSRF_VALIDATION_FAILED")
	rec := f.request("POST", "/api/v1/auth/refresh", "", old, true)
	status(t, rec, 204)
	current := old
	cookies := rec.Result().Cookies()
	if len(cookies) != 2 {
		t.Fatal("missing credential cookies")
	}
	for _, cookie := range cookies {
		if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode || cookie.Domain != "" {
			t.Fatalf("insecure attributes on %s", cookie.Name)
		}
		switch cookie.Name {
		case "safevault_access":
			current.access = cookie.Value
			if cookie.Path != "/api/v1" || cookie.MaxAge != 300 {
				t.Fatal("access cookie scope or age")
			}
		case "safevault_refresh":
			current.refresh = cookie.Value
			if cookie.Path != "/api/v1/auth" || cookie.MaxAge != 900 {
				t.Fatal("refresh cookie scope or age")
			}
		default:
			t.Fatal("unexpected cookie")
		}
	}
	*f.clock = base.Add(16 * time.Minute)
	var record database.Refresh
	if err := f.db.DB.Collection("refresh_tokens").FindOne(context.Background(), bson.M{"tokenHash": auth.Hash(old.refresh)}).Decode(&record); err != nil {
		t.Fatal(err)
	}
	if record.Status != "consumed" || record.Consumed == nil || !record.Cleanup.Equal(base.Add(8*time.Hour)) || !record.Expires.Equal(base.Add(15*time.Minute)) {
		t.Fatal("consumed refresh retention incorrect")
	}
	rec = f.request("POST", "/api/v1/auth/refresh", "", old, true)
	status(t, rec, 401, "REFRESH_TOKEN_REUSE")
	for _, cookie := range rec.Result().Cookies() {
		if cookie.MaxAge >= 0 {
			t.Fatal("reuse did not clear cookies")
		}
	}
	status(t, f.request("POST", "/api/v1/auth/refresh", "", current, true), 401, "SESSION_REVOKED")
	status(t, f.request("POST", "/api/v1/auth/refresh", "", other, true), 401, "INVALID_REFRESH_TOKEN")

	one := f.login(t, "sub", "new@example.test")
	two := f.login(t, "sub", "new@example.test")
	active := f.request("GET", "/api/v1/sessions", "", one, false)
	status(t, active, 200, two.claims.SID)
	if strings.Contains(active.Body.String(), other.claims.SID) || strings.Contains(active.Body.String(), old.claims.SID) {
		t.Fatal("session list included an idle-expired or revoked session")
	}
	status(t, f.request("DELETE", "/api/v1/sessions/"+two.claims.SID, "", one, true), 204)
	status(t, f.request("GET", "/api/v1/auth/me", "", two, false), 401, "SESSION_REVOKED")
	second := f.login(t, "sub", "new@example.test")
	status(t, f.request("POST", "/api/v1/auth/logout", "", one, true), 204)
	status(t, f.request("GET", "/api/v1/auth/me", "", one, false), 401, "SESSION_REVOKED")
	status(t, f.request("GET", "/api/v1/auth/me", "", second, false), 200)
	third := f.login(t, "sub", "new@example.test")
	status(t, f.request("POST", "/api/v1/auth/logout-all", "", second, true), 204)
	status(t, f.request("GET", "/api/v1/auth/me", "", third, false), 401, "SESSION_REVOKED")
}

func TestConcurrentRefreshAndAbsoluteDeadline(t *testing.T) {
	f := setup(t)
	id := f.login(t, "race", "fixture@example.test")
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- f.request("POST", "/api/v1/auth/refresh", "", id, true) }()
	}
	a, b := <-results, <-results
	if a.Code != 204 {
		a, b = b, a
	}
	status(t, a, 204)
	status(t, b, 401, "REFRESH_TOKEN_REUSE")
	status(t, f.request("GET", "/api/v1/auth/me", "", id, false), 401, "SESSION_REVOKED")
	current := f.login(t, "deadline", "fixture@example.test")
	start := *f.clock
	raw := current.refresh
	var creds auth.Credentials
	for f.clock.Before(start.Add(7*time.Hour + 50*time.Minute)) {
		*f.clock = f.clock.Add(10 * time.Minute)
		var err error
		creds, err = f.sessions.Refresh(context.Background(), raw)
		if err != nil {
			t.Fatalf("sliding refresh: %v", err)
		}
		raw = creds.Refresh
	}
	if !creds.RefreshEnd.Equal(start.Add(8 * time.Hour)) {
		t.Fatal("refresh extended absolute deadline")
	}
	*f.clock = start.Add(8*time.Hour - 2*time.Minute)
	creds, err := f.sessions.Refresh(context.Background(), raw)
	if err != nil || !creds.AccessEnd.Equal(start.Add(8*time.Hour)) || !creds.RefreshEnd.Equal(creds.AccessEnd) {
		t.Fatalf("token deadlines unclamped: %+v %v", creds.AccessEnd, err)
	}
	*f.clock = start.Add(8 * time.Hour)
	status(t, f.request("POST", "/api/v1/auth/refresh", "", identity{refresh: creds.Refresh, csrf: current.csrf}, true), 401)
}

func encoded(size int) string { return base64.StdEncoding.EncodeToString(make([]byte, size)) }
func notebookBody(id string) string {
	return fmt.Sprintf(`{"id":%q,"name":"Development","description":"metadata","icon":"code","color":"blue",%s}`, id, envelope())
}
func envelope() string {
	return fmt.Sprintf(`"encryptedNotebookKey":%q,"keyNonce":%q,"kdf":{"algorithm":"argon2id","salt":%q,"memoryKiB":131072,"iterations":3,"parallelism":1,"keyLength":32},"cryptoVersion":1`, encoded(48), encoded(12), encoded(16))
}
func noteBody(prefix string) string {
	return fmt.Sprintf(`{%s,"ciphertext":%q,"nonce":%q,"cryptoVersion":1}`, prefix, encoded(32), encoded(12))
}

func TestVaultOwnershipRevisionsAndCascade(t *testing.T) {
	f := setup(t)
	owner := f.login(t, "owner", "owner@example.test")
	stranger := f.login(t, "stranger", "stranger@example.test")
	status(t, f.request("DELETE", "/api/v1/sessions/"+owner.claims.SID, "", stranger, true), 404, "SESSION_NOT_FOUND")
	const root = "/api/v1/notebooks"
	id, other, note := uuid.NewString(), uuid.NewString(), uuid.NewString()
	path := root + "/" + id
	status(t, f.request("POST", root, notebookBody(id), owner, false), 403, "CSRF_VALIDATION_FAILED")
	status(t, f.request("POST", root, notebookBody(id), owner, true), 201, "encryptedNotebookKey")
	status(t, f.request("POST", root, notebookBody(id), owner, true), 409, "RESOURCE_ALREADY_EXISTS")
	status(t, f.request("POST", root, notebookBody(other), owner, true), 201)
	status(t, f.request("POST", root, notebookBody(uuid.NewString()), owner, true), 409)
	first := f.request("GET", root+"?limit=1", "", owner, false)
	status(t, first, 200, `"hasMore":true`)
	if strings.Contains(first.Body.String(), "encryptedNotebookKey") {
		t.Fatal("notebook list included key material")
	}
	var page struct {
		NextCursor string
		Items      []database.Notebook
	}
	getData(t, first, &page)
	second := f.request("GET", root+"?limit=1&cursor="+page.NextCursor, "", owner, false)
	status(t, second, 200, `"hasMore":false`)
	var next struct{ Items []database.Notebook }
	getData(t, second, &next)
	if len(page.Items) != 1 || len(next.Items) != 1 || page.Items[0].ID == next.Items[0].ID {
		t.Fatal("pagination returned overlap")
	}
	status(t, f.request("GET", root, "", stranger, false), 200, `"items":[]`)
	status(t, f.request("GET", path, "", stranger, false), 404, "NOTEBOOK_NOT_FOUND")
	status(t, f.request("GET", path, "", owner, false), 200, "encryptedNotebookKey")
	status(t, f.request("PATCH", path, `{"expectedRevision":1,"name":"Changed"}`, owner, true), 200, `"revision":2`)
	status(t, f.request("PATCH", path, `{"expectedRevision":1,"name":"Stale"}`, owner, true), 409, "REVISION_CONFLICT")
	status(t, f.request("PATCH", path, `{"expectedRevision":2,"userId":"another"}`, owner, true), 400, "INVALID_REQUEST")
	status(t, f.request("PUT", path+"/key", `{"expectedKeyRevision":1,`+envelope()+"}", owner, true), 200, `"keyRevision":2`)
	status(t, f.request("PUT", path+"/key", `{"expectedKeyRevision":1,`+envelope()+"}", owner, true), 409, "REVISION_CONFLICT")
	notes := path + "/notes"
	status(t, f.request("POST", notes, noteBody(`"id":"`+note+`"`), owner, true), 201)
	status(t, f.request("GET", notes, "", owner, false), 200, note)
	status(t, f.request("GET", notes+"/"+note, "", owner, false), 200, `"revision":1`)
	status(t, f.request("GET", notes+"/"+note, "", stranger, false), 404, "NOTE_NOT_FOUND")
	status(t, f.request("GET", root+"/"+other+"/notes/"+note, "", owner, false), 404, "NOTE_NOT_FOUND")
	status(t, f.request("PUT", notes+"/"+note, noteBody(`"expectedRevision":1`), owner, true), 200, `"revision":2`)
	status(t, f.request("PUT", notes+"/"+note, noteBody(`"expectedRevision":1`), owner, true), 409, "REVISION_CONFLICT")
	status(t, f.request("DELETE", notes+"/"+note+"?expectedRevision=1", "", owner, true), 409, "REVISION_CONFLICT")
	status(t, f.request("DELETE", notes+"/"+note+"?expectedRevision=2", "", owner, true), 204)
	status(t, f.request("GET", notes+"/"+note, "", owner, false), 404, "NOTE_NOT_FOUND")

	results := make(chan *httptest.ResponseRecorder, 2)
	go func() { results <- f.request("POST", notes, noteBody(`"id":"`+uuid.NewString()+`"`), owner, true) }()
	go func() { results <- f.request("DELETE", path, "", owner, true) }()
	one, two := <-results, <-results
	if one.Code != 204 {
		one, two = two, one
	}
	status(t, one, 204)
	if two.Code != 404 && two.Code != 201 {
		t.Fatalf("racing create returned %d: %s", two.Code, two.Body)
	}
	count, err := f.db.DB.Collection("notes").CountDocuments(context.Background(), bson.M{"notebookId": id})
	if err != nil || count != 0 {
		t.Fatalf("orphaned notes: %d, %v", count, err)
	}
}
