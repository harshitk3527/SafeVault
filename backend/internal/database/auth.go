package database

import (
	"context"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

func (s *Store) SaveOAuth(ctx context.Context, row OAuth) error {
	_, err := s.DB.Collection("oauth_transactions").InsertOne(ctx, row)
	return err
}

func (s *Store) TakeOAuth(ctx context.Context, state, browser string, at time.Time) (OAuth, error) {
	return decode[OAuth](s.DB.Collection("oauth_transactions").FindOneAndDelete(ctx, bson.M{"_id": state, "browserHash": browser, "expiresAt": bson.M{"$gt": at}}))
}

func (s *Store) UpsertUser(ctx context.Context, profile User, at time.Time) (User, error) {
	filter := bson.M{"googleSub": profile.Sub}
	update := bson.M{"$set": bson.M{"email": profile.Email, "name": profile.Name, "picture": profile.Picture, "updatedAt": at, "lastLoginAt": at}, "$setOnInsert": bson.M{"createdAt": at}}
	users := s.DB.Collection("users")
	opts := options.FindOneAndUpdate().SetReturnDocument(options.After)
	user, err := decode[User](users.FindOneAndUpdate(ctx, filter, update, opts.SetUpsert(true)))
	if mongo.IsDuplicateKeyError(err) {
		return decode[User](users.FindOneAndUpdate(ctx, filter, update, opts.SetUpsert(false)))
	}
	return user, err
}
func (s *Store) User(ctx context.Context, id bson.ObjectID) (User, error) {
	return decode[User](s.DB.Collection("users").FindOne(ctx, bson.M{"_id": id}))
}

func (s *Store) StartSession(ctx context.Context, row Session, token Refresh) error {
	return s.transaction(ctx, func(ctx context.Context) error {
		if _, err := s.DB.Collection("sessions").InsertOne(ctx, row); err != nil {
			return err
		}
		_, err := s.DB.Collection("refresh_tokens").InsertOne(ctx, token)
		return err
	})
}

func (s *Store) Session(ctx context.Context, user bson.ObjectID, id string, at time.Time) (Session, error) {
	row, err := decode[Session](s.DB.Collection("sessions").FindOne(ctx, bson.M{"_id": id, "userId": user}))
	if err == nil {
		err = sessionStatus(row, at)
	}
	return row, err
}
func sessionStatus(row Session, at time.Time) error {
	if row.Revoked != nil {
		return ErrRevoked
	}
	if !at.Before(row.Expires) {
		return ErrExpired
	}
	return nil
}

func (s *Store) FromRefresh(ctx context.Context, hash string, at time.Time) (Session, error) {
	token, err := decode[Refresh](s.DB.Collection("refresh_tokens").FindOne(ctx, bson.M{"tokenHash": hash, "status": "active", "expiresAt": bson.M{"$gt": at}}))
	if errors.Is(err, ErrNotFound) {
		return Session{}, ErrRefresh
	}
	if err != nil {
		return Session{}, err
	}
	row, err := decode[Session](s.DB.Collection("sessions").FindOne(ctx, bson.M{"_id": token.SessionID, "familyId": token.Family}))
	if err == nil {
		err = sessionStatus(row, at)
	}
	return row, err
}

// RefreshSession identifies the CSRF binding for a refresh attempt. Consumed
// records remain eligible so a correctly authorized replay can revoke its family.
func (s *Store) RefreshSession(ctx context.Context, hash string, at time.Time) (string, error) {
	row, err := decode[Refresh](s.DB.Collection("refresh_tokens").FindOne(ctx, bson.M{"tokenHash": hash, "cleanupAt": bson.M{"$gt": at}}))
	if errors.Is(err, ErrNotFound) {
		err = ErrRefresh
	}
	return row.SessionID, err
}

func (s *Store) Rotate(ctx context.Context, hash, next string, now func() time.Time, ttl time.Duration) (Session, time.Time, error) {
	var row Session
	var expiration time.Time
	var outcome error
	err := s.transaction(ctx, func(ctx context.Context) error {
		outcome = nil
		at := now().UTC().Truncate(time.Millisecond)
		tokens := s.DB.Collection("refresh_tokens")
		token, e := decode[Refresh](tokens.FindOne(ctx, bson.M{"tokenHash": hash}))
		if errors.Is(e, ErrNotFound) {
			return ErrRefresh
		}
		if e != nil {
			return e
		}
		if !at.Before(token.Cleanup) {
			return ErrExpired
		}
		filter := bson.M{"_id": token.SessionID, "familyId": token.Family}
		row, e = decode[Session](s.DB.Collection("sessions").FindOne(ctx, filter))
		if e != nil {
			return e
		}
		if token.Status == "consumed" {
			if e = s.revoke(ctx, filter, bson.M{"familyId": token.Family}, at); e != nil {
				return e
			}
			outcome = ErrReuse
			return nil
		}
		if e = sessionStatus(row, at); e != nil {
			return e
		}
		if token.Status != "active" || !at.Before(token.Expires) {
			return ErrRefresh
		}
		expiration = at.Add(ttl)
		if row.Expires.Before(expiration) {
			expiration = row.Expires
		}
		// Every rotation and revocation writes the session document. MongoDB retries
		// a conflicting transaction with a fresh snapshot, including token status.
		sessions := s.DB.Collection("sessions")
		if _, e = sessions.UpdateOne(ctx, filter, bson.M{"$set": bson.M{"lastUsedAt": at, "refreshUntil": expiration}, "$inc": bson.M{"rotation": 1}}); e != nil {
			return e
		}
		consumed, e := tokens.UpdateOne(ctx, bson.M{"tokenHash": hash, "status": "active"}, bson.M{"$set": bson.M{"status": "consumed", "consumedAt": at}})
		if e != nil {
			return e
		}
		if consumed.ModifiedCount != 1 {
			return ErrRefresh
		}
		_, e = tokens.InsertOne(ctx, Refresh{SessionID: row.ID, Family: row.Family, Hash: next, Status: "active", Created: at, Expires: expiration, Cleanup: row.Expires})
		return e
	})
	if err == nil {
		err = outcome
	}
	return row, expiration, err
}

func (s *Store) revoke(ctx context.Context, sessions, tokens bson.M, at time.Time) error {
	sessions["revokedAt"] = nil
	if _, err := s.DB.Collection("sessions").UpdateMany(ctx, sessions, bson.M{"$set": bson.M{"revokedAt": at}}); err != nil {
		return err
	}
	tokens["status"] = "active"
	_, err := s.DB.Collection("refresh_tokens").UpdateMany(ctx, tokens, bson.M{"$set": bson.M{"status": "revoked"}})
	return err
}

func (s *Store) Revoke(ctx context.Context, user bson.ObjectID, id string, at time.Time) error {
	return s.transaction(ctx, func(ctx context.Context) error {
		scope := bson.M{"userId": user}
		if id != "" {
			scope["_id"] = id
			row, err := decode[Session](s.DB.Collection("sessions").FindOne(ctx, scope))
			if err != nil {
				return err
			}
			return s.revoke(ctx, scope, bson.M{"familyId": row.Family}, at)
		}
		cursor, err := s.DB.Collection("sessions").Find(ctx, bson.M{"userId": user, "revokedAt": nil, "expiresAt": bson.M{"$gt": at}}, options.Find().SetProjection(bson.M{"familyId": 1}))
		if err != nil {
			return err
		}
		var rows []Session
		if err = cursor.All(ctx, &rows); err != nil {
			return err
		}
		families := make([]string, 0, len(rows))
		for _, row := range rows {
			families = append(families, row.Family)
		}
		scope["familyId"] = bson.M{"$in": families}
		return s.revoke(ctx, scope, bson.M{"familyId": bson.M{"$in": families}}, at)
	})
}

func (s *Store) Sessions(ctx context.Context, user bson.ObjectID, at time.Time, after Cursor, limit int) ([]Session, error) {
	scope := bson.M{"userId": user, "revokedAt": nil, "expiresAt": bson.M{"$gt": at}, "refreshUntil": bson.M{"$gt": at}}
	return list[Session](ctx, s.DB.Collection("sessions"), scope, after, limit, "createdAt", nil)
}
