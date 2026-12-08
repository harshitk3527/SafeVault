package auth

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

type SessionStore interface {
	UpsertUser(context.Context, database.User, time.Time) (database.User, error)
	StartSession(context.Context, database.Session, database.Refresh) error
	Rotate(context.Context, string, string, func() time.Time, time.Duration) (database.Session, time.Time, error)
	Session(context.Context, bson.ObjectID, string, time.Time) (database.Session, error)
}
type Sessions struct {
	Store              SessionStore
	Tokens             Tokens
	RefreshTTL, MaxAge time.Duration
}
type Credentials struct {
	Access, Refresh       string
	AccessEnd, RefreshEnd time.Time
}

func (s Sessions) Start(ctx context.Context, profile database.User, agent string) (Credentials, error) {
	at := s.Tokens.Clock().UTC().Truncate(time.Millisecond)
	user, err := s.Store.UpsertUser(ctx, profile, at)
	if err != nil {
		return Credentials{}, err
	}
	id, err := uuid.NewRandom()
	if err != nil {
		return Credentials{}, err
	}
	family, err := uuid.NewRandom()
	if err != nil {
		return Credentials{}, err
	}
	if len(agent) > 256 {
		agent = agent[:256]
	}
	agent = strings.ToValidUTF8(agent, "")
	row := database.Session{ID: id.String(), UserID: user.ID, Family: family.String(), Created: at, Used: at, Expires: at.Add(s.MaxAge), Agent: agent}
	row.RefreshUntil = Deadline(at, s.RefreshTTL, row.Expires)
	raw, err := Random()
	if err != nil {
		return Credentials{}, err
	}
	access, accessEnd, err := s.Tokens.Issue(row)
	if err != nil {
		return Credentials{}, err
	}
	err = s.Store.StartSession(ctx, row, database.Refresh{SessionID: row.ID, Family: row.Family, Hash: Hash(raw), Status: "active", Created: at, Expires: row.RefreshUntil, Cleanup: row.Expires})
	if err != nil {
		return Credentials{}, err
	}
	return Credentials{Access: access, Refresh: raw, AccessEnd: accessEnd, RefreshEnd: row.RefreshUntil}, nil
}
func (s Sessions) Refresh(ctx context.Context, raw string) (Credentials, error) {
	if !ValidOpaque(raw) {
		return Credentials{}, database.ErrRefresh
	}
	next, err := Random()
	if err != nil {
		return Credentials{}, err
	}
	row, end, err := s.Store.Rotate(ctx, Hash(raw), Hash(next), s.Tokens.Clock, s.RefreshTTL)
	if err != nil {
		return Credentials{}, err
	}
	access, accessEnd, err := s.Tokens.Issue(row)
	if err != nil {
		return Credentials{}, err
	}
	return Credentials{Access: access, Refresh: next, AccessEnd: accessEnd, RefreshEnd: end}, nil
}
func (s Sessions) Authenticate(ctx context.Context, raw string) (database.Session, error) {
	claims, err := s.Tokens.Verify(raw)
	if err != nil {
		return database.Session{}, err
	}
	user, _ := bson.ObjectIDFromHex(claims.Subject)
	return s.Store.Session(ctx, user, claims.SID, s.Tokens.Clock())
}
