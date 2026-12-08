package database

import (
	"context"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
	"go.mongodb.org/mongo-driver/v2/mongo/readconcern"
	"go.mongodb.org/mongo-driver/v2/mongo/readpref"
	"go.mongodb.org/mongo-driver/v2/mongo/writeconcern"
)

type Store struct {
	Client *mongo.Client
	DB     *mongo.Database
}

func Open(ctx context.Context, uri, name string, timeout time.Duration) (*Store, error) {
	client, err := mongo.Connect(options.Client().ApplyURI(uri).
		SetConnectTimeout(timeout).SetServerSelectionTimeout(timeout).
		SetReadPreference(readpref.Primary()).SetWriteConcern(writeconcern.Majority()))
	if err != nil {
		return nil, err
	}
	s := &Store{Client: client, DB: client.Database(name)}
	if err = s.Ready(ctx); err != nil {
		closeCtx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		_ = client.Disconnect(closeCtx)
		return nil, err
	}
	return s, nil
}

func (s *Store) Ready(ctx context.Context) error {
	var hello struct {
		Set      string `bson:"setName"`
		Message  string `bson:"msg"`
		Writable bool   `bson:"isWritablePrimary"`
	}
	if err := s.DB.RunCommand(ctx, bson.D{{Key: "hello", Value: 1}}, options.RunCmd().SetReadPreference(readpref.Primary())).Decode(&hello); err != nil {
		return err
	}
	if hello.Set == "" && hello.Message != "isdbgrid" {
		return errors.New("MongoDB transactions require a replica set or sharded deployment")
	}
	if !hello.Writable {
		return errors.New("MongoDB has no writable primary")
	}
	return nil
}

func index(fields ...string) mongo.IndexModel {
	var keys bson.D
	for _, f := range fields {
		order := 1
		if f[0] == '-' {
			order = -1
			f = f[1:]
		}
		keys = append(keys, bson.E{Key: f, Value: order})
	}
	return mongo.IndexModel{Keys: keys}
}
func unique(field string) mongo.IndexModel {
	m := index(field)
	m.Options = options.Index().SetUnique(true)
	return m
}
func ttl(field string) mongo.IndexModel {
	m := index(field)
	m.Options = options.Index().SetExpireAfterSeconds(0)
	return m
}
func (s *Store) Indexes(ctx context.Context) error {
	active := unique("sessionId")
	active.Options.SetName("one_active_refresh").SetPartialFilterExpression(bson.M{"status": "active"})
	specs := map[string][]mongo.IndexModel{
		"users":              {unique("googleSub")},
		"notebooks":          {index("userId"), index("userId", "-updatedAt", "-_id")},
		"notes":              {index("userId", "notebookId"), index("userId", "notebookId", "-updatedAt", "-_id")},
		"sessions":           {index("userId"), unique("familyId"), ttl("expiresAt")},
		"refresh_tokens":     {unique("tokenHash"), index("familyId"), index("sessionId"), active, ttl("cleanupAt")},
		"oauth_transactions": {ttl("expiresAt")},
	}
	for name, models := range specs {
		if _, err := s.DB.Collection(name).Indexes().CreateMany(ctx, models); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) transaction(ctx context.Context, f func(context.Context) error) error {
	session, err := s.Client.StartSession()
	if err != nil {
		return err
	}
	defer session.EndSession(ctx)
	opts := options.Transaction().SetReadConcern(readconcern.Snapshot()).SetWriteConcern(writeconcern.Majority())
	_, err = session.WithTransaction(ctx, func(ctx context.Context) (any, error) { return nil, f(ctx) }, opts)
	return err
}

func decode[T any](result *mongo.SingleResult) (T, error) {
	var row T
	err := result.Decode(&row)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = ErrNotFound
	}
	return row, err
}
