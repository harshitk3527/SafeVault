package api

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	json "encoding/json/v2"
	"errors"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

type createNotebookInput struct {
	ID string `json:"id"`
	database.Metadata
	database.Envelope
}
type patchNotebookInput struct {
	Revision    int64   `json:"expectedRevision"`
	Name        *string `json:"name"`
	Description *string `json:"description"`
	Icon        *string `json:"icon"`
	Color       *string `json:"color"`
}
type replaceKeyInput struct {
	Revision int64 `json:"expectedKeyRevision"`
	database.Envelope
}
type noteInput struct {
	Ciphertext string `json:"ciphertext"`
	Nonce      string `json:"nonce"`
	Version    int    `json:"cryptoVersion"`
}
type createNoteInput struct {
	ID string `json:"id"`
	noteInput
}
type updateNoteInput struct {
	Revision int64 `json:"expectedRevision"`
	noteInput
}

func payloadTooLarge(c *gin.Context) {
	fail(c, 413, "PAYLOAD_TOO_LARGE", "Request payload exceeds the limit")
}
func decodeBody(c *gin.Context, dst any) bool {
	mimeType, _, err := mime.ParseMediaType(c.GetHeader("Content-Type"))
	if err != nil || mimeType != "application/json" {
		fail(c, 400, "INVALID_REQUEST", "Expected application/json")
		return false
	}
	body, err := io.ReadAll(c.Request.Body)
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		payloadTooLarge(c)
		return false
	}
	if err != nil {
		fail(c, 400, "INVALID_REQUEST", "Could not read request")
		return false
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 || body[0] != '{' || json.Unmarshal(body, dst, json.RejectUnknownMembers(true)) != nil {
		fail(c, 400, "INVALID_REQUEST", "Invalid JSON or unexpected fields")
		return false
	}
	return true
}
func idParam(name string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !auth.ValidUUID(c.Param(name)) {
			invalid(c)
			return
		}
		c.Next()
	}
}
func textField(value string, max int, required bool) bool {
	return utf8.RuneCountInString(value) <= max && (!required || strings.TrimSpace(value) != "") &&
		strings.IndexFunc(value, func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\t' }) < 0
}
func revisionValid(v int64) bool { return v >= 1 && v < math.MaxInt64 }
func base64Length(value string, min, max int) bool {
	if len(value) < base64.StdEncoding.EncodedLen(min) || len(value) > base64.StdEncoding.EncodedLen(max) || strings.ContainsAny(value, "\r\n") {
		return false
	}
	decoded, err := base64.StdEncoding.Strict().DecodeString(value)
	return err == nil && len(decoded) >= min && len(decoded) <= max
}
func versionOK(c *gin.Context, v int) bool {
	if v != 1 {
		fail(c, 400, "UNSUPPORTED_CRYPTO_VERSION", "Cryptographic version is unsupported")
		return false
	}
	return true
}
func envelopeOK(c *gin.Context, e database.Envelope) bool {
	if !versionOK(c, e.Version) {
		return false
	}
	k := e.KDF
	if !base64Length(e.Key, 48, 48) || !base64Length(e.Nonce, 12, 12) || !base64Length(k.Salt, 16, 16) ||
		k.Algorithm != "argon2id" || k.Memory < 65536 || k.Memory > 262144 || k.Iterations < 2 || k.Iterations > 5 ||
		k.Parallelism < 1 || k.Parallelism > 4 || k.Length != 32 {
		fail(c, 400, "INVALID_CRYPTO_PAYLOAD", "Invalid notebook key envelope")
		return false
	}
	return true
}
func (a API) noteOK(c *gin.Context, n noteInput) bool {
	if !versionOK(c, n.Version) {
		return false
	}
	if len(n.Ciphertext) > base64.StdEncoding.EncodedLen(a.Config.CipherBytes) {
		payloadTooLarge(c)
		return false
	}
	decoded, err := base64.StdEncoding.Strict().DecodeString(n.Ciphertext)
	if len(decoded) > a.Config.CipherBytes {
		payloadTooLarge(c)
		return false
	}
	if err != nil || len(decoded) < 17 || strings.ContainsAny(n.Ciphertext, "\r\n") || !base64Length(n.Nonce, 12, 12) {
		fail(c, 400, "INVALID_CRYPTO_PAYLOAD", "Invalid encrypted note payload")
		return false
	}
	return true
}

func (a API) page(c *gin.Context) (database.Cursor, int, bool) {
	query := c.Request.URL.Query()
	limit := a.Config.Page
	if values, exists := query["limit"]; exists {
		n, err := strconv.Atoi(values[0])
		if len(values) != 1 || err != nil || n < 1 || n > a.Config.MaxPage {
			invalid(c)
			return database.Cursor{}, 0, false
		}
		limit = n
	}
	if values, exists := query["cursor"]; exists {
		var raw []byte
		if len(values) == 1 && len(values[0]) == 59 {
			raw, _ = base64.RawURLEncoding.Strict().DecodeString(values[0])
		}
		if len(raw) != 44 || !auth.ValidUUID(string(raw[8:])) {
			invalid(c)
			return database.Cursor{}, 0, false
		}
		ms := binary.BigEndian.Uint64(raw[:8])
		if ms > 253402300799999 {
			invalid(c)
			return database.Cursor{}, 0, false
		}
		return database.Cursor{Updated: time.UnixMilli(int64(ms)), ID: string(raw[8:])}, limit, true
	}
	return database.Cursor{}, limit, true
}
func paginate[T any](c *gin.Context, rows []T, limit int, key func(T) (time.Time, string)) {
	var cursor any
	more := len(rows) > limit
	if more {
		rows = rows[:limit]
		at, id := key(rows[limit-1])
		raw := binary.BigEndian.AppendUint64(nil, uint64(at.UnixMilli()))
		cursor = base64.RawURLEncoding.EncodeToString(append(raw, id...))
	}
	success(c, 200, "", gin.H{"items": rows, "nextCursor": cursor, "hasMore": more})
}

func (a API) listNotebooks(c *gin.Context) {
	after, limit, ok := a.page(c)
	if !ok {
		return
	}
	rows, err := a.Store.Notebooks(c.Request.Context(), session(c).UserID, after, limit)
	if err != nil {
		apiError(c, err, "Notebook")
		return
	}
	for i := range rows {
		rows[i].Envelope = nil
	}
	paginate(c, rows, limit, func(n database.Notebook) (time.Time, string) { return n.Updated, n.ID })
}
func (a API) createNotebook(c *gin.Context) {
	var input createNotebookInput
	if !decodeBody(c, &input) {
		return
	}
	if !auth.ValidUUID(input.ID) || !textField(input.Name, 120, true) || !textField(input.Description, 500, false) ||
		!textField(input.Icon, 40, false) || !textField(input.Color, 40, false) {
		invalid(c)
		return
	}
	if !envelopeOK(c, input.Envelope) {
		return
	}
	at := a.Sessions.Tokens.Clock().UTC().Truncate(time.Millisecond)
	row := database.Notebook{ID: input.ID, UserID: session(c).UserID, Metadata: input.Metadata, Envelope: &input.Envelope, Revision: 1, KeyRevision: 1, Created: at, Updated: at}
	if err := a.Store.CreateNotebook(c.Request.Context(), row, a.Config.Notebooks); err != nil {
		apiError(c, err, "Notebook")
		return
	}
	success(c, 201, "Notebook created successfully", row)
}
func (a API) getNotebook(c *gin.Context) {
	row, err := a.Store.Notebook(c.Request.Context(), session(c).UserID, c.Param("notebookId"))
	if err != nil {
		apiError(c, err, "Notebook")
		return
	}
	success(c, 200, "", row)
}
func (a API) updateNotebook(c *gin.Context) {
	var input patchNotebookInput
	if !decodeBody(c, &input) {
		return
	}
	fields := map[string]string{}
	for _, f := range []struct {
		name  string
		value *string
		max   int
	}{
		{"name", input.Name, 120}, {"description", input.Description, 500}, {"icon", input.Icon, 40}, {"color", input.Color, 40},
	} {
		if f.value == nil {
			continue
		}
		if !textField(*f.value, f.max, f.name == "name") {
			invalid(c)
			return
		}
		fields[f.name] = *f.value
	}
	if len(fields) == 0 || !revisionValid(input.Revision) {
		invalid(c)
		return
	}
	row, err := a.Store.UpdateNotebook(c.Request.Context(), session(c).UserID, c.Param("notebookId"), input.Revision, fields, a.Sessions.Tokens.Clock())
	if err != nil {
		apiError(c, err, "Notebook")
		return
	}
	row.Envelope = nil
	success(c, 200, "", row)
}
func (a API) replaceKey(c *gin.Context) {
	var input replaceKeyInput
	if !decodeBody(c, &input) {
		return
	}
	if !revisionValid(input.Revision) {
		invalid(c)
		return
	}
	if !envelopeOK(c, input.Envelope) {
		return
	}
	row, err := a.Store.ReplaceKey(c.Request.Context(), session(c).UserID, c.Param("notebookId"), input.Revision, input.Envelope, a.Sessions.Tokens.Clock())
	if err != nil {
		apiError(c, err, "Notebook")
		return
	}
	success(c, 200, "", row)
}
func (a API) deleteNotebook(c *gin.Context) {
	if err := a.Store.DeleteNotebook(c.Request.Context(), session(c).UserID, c.Param("notebookId")); err != nil {
		apiError(c, err, "Notebook")
		return
	}
	c.Status(204)
}

func (a API) listNotes(c *gin.Context) {
	after, limit, ok := a.page(c)
	if !ok {
		return
	}
	rows, err := a.Store.Notes(c.Request.Context(), session(c).UserID, c.Param("notebookId"), after, limit)
	if err != nil {
		apiError(c, err, "Notebook")
		return
	}
	paginate(c, rows, limit, func(n database.Note) (time.Time, string) { return n.Updated, n.ID })
}
func (a API) note(c *gin.Context, id string, input noteInput) database.Note {
	at := a.Sessions.Tokens.Clock().UTC().Truncate(time.Millisecond)
	return database.Note{ID: id, UserID: session(c).UserID, NotebookID: c.Param("notebookId"), Ciphertext: input.Ciphertext, Nonce: input.Nonce, Version: input.Version, Revision: 1, Updated: at, Created: at}
}
func (a API) createNote(c *gin.Context) {
	var input createNoteInput
	if !decodeBody(c, &input) {
		return
	}
	if !auth.ValidUUID(input.ID) {
		invalid(c)
		return
	}
	if !a.noteOK(c, input.noteInput) {
		return
	}
	row := a.note(c, input.ID, input.noteInput)
	if err := a.Store.CreateNote(c.Request.Context(), row, a.Config.Notes); err != nil {
		apiError(c, err, "Notebook")
		return
	}
	success(c, 201, "Note created successfully", row)
}
func (a API) getNote(c *gin.Context) {
	row, err := a.Store.Note(c.Request.Context(), session(c).UserID, c.Param("notebookId"), c.Param("noteId"))
	if err != nil {
		apiError(c, err, "Note")
		return
	}
	success(c, 200, "", row)
}
func (a API) updateNote(c *gin.Context) {
	var input updateNoteInput
	if !decodeBody(c, &input) {
		return
	}
	if !revisionValid(input.Revision) {
		invalid(c)
		return
	}
	if !a.noteOK(c, input.noteInput) {
		return
	}
	row, err := a.Store.UpdateNote(c.Request.Context(), a.note(c, c.Param("noteId"), input.noteInput), input.Revision)
	if err != nil {
		apiError(c, err, "Note")
		return
	}
	success(c, 200, "", row)
}
func (a API) deleteNote(c *gin.Context) {
	values := c.Request.URL.Query()["expectedRevision"]
	if len(values) != 1 {
		invalid(c)
		return
	}
	revision, err := strconv.ParseInt(values[0], 10, 64)
	if err != nil || !revisionValid(revision) {
		invalid(c)
		return
	}
	err = a.Store.DeleteNote(c.Request.Context(), session(c).UserID, c.Param("notebookId"), c.Param("noteId"), revision)
	if err != nil {
		apiError(c, err, "Note")
		return
	}
	c.Status(204)
}
func (a API) listSessions(c *gin.Context) {
	after, limit, ok := a.page(c)
	if !ok {
		return
	}
	current := session(c)
	rows, err := a.Store.Sessions(c.Request.Context(), current.UserID, a.Sessions.Tokens.Clock(), after, limit)
	if err != nil {
		apiError(c, err, "Session")
		return
	}
	paginate(c, rows, limit, func(s database.Session) (time.Time, string) { return s.Created, s.ID })
}
