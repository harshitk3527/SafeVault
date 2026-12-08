package database

import (
	"context"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

func list[T any](ctx context.Context, col *mongo.Collection, scope bson.M, after Cursor, limit int, field string, projection bson.M) ([]T, error) {
	if after.ID != "" {
		scope["$or"] = bson.A{bson.M{field: bson.M{"$lt": after.Updated}}, bson.M{field: after.Updated, "_id": bson.M{"$lt": after.ID}}}
	}
	opts := options.Find().SetSort(bson.D{{Key: field, Value: -1}, {Key: "_id", Value: -1}}).SetLimit(int64(limit + 1))
	if projection != nil {
		opts.SetProjection(projection)
	}
	cursor, err := col.Find(ctx, scope, opts)
	if err != nil {
		return nil, err
	}
	rows := make([]T, 0)
	err = cursor.All(ctx, &rows)
	return rows, err
}

func notebookScope(user bson.ObjectID, id string) bson.M { return bson.M{"_id": id, "userId": user} }
func notesScope(user bson.ObjectID, notebook string) bson.M {
	return bson.M{"userId": user, "notebookId": notebook}
}

func (s *Store) Notebooks(ctx context.Context, user bson.ObjectID, after Cursor, limit int) ([]Notebook, error) {
	projection := bson.M{"encryptedNotebookKey": 0, "keyNonce": 0, "kdf": 0, "cryptoVersion": 0, "noteWrites": 0}
	return list[Notebook](ctx, s.DB.Collection("notebooks"), bson.M{"userId": user}, after, limit, "updatedAt", projection)
}
func (s *Store) Notebook(ctx context.Context, user bson.ObjectID, id string) (Notebook, error) {
	return decode[Notebook](s.DB.Collection("notebooks").FindOne(ctx, notebookScope(user, id)))
}
func (s *Store) CreateNotebook(ctx context.Context, n Notebook, quota int) error {
	return s.transaction(ctx, func(ctx context.Context) error {
		result, err := s.DB.Collection("users").UpdateOne(ctx, bson.M{"_id": n.UserID}, bson.M{"$inc": bson.M{"notebookWrites": 1}})
		if err != nil {
			return err
		}
		if result.MatchedCount == 0 {
			return ErrNotFound
		}
		col := s.DB.Collection("notebooks")
		count, err := col.CountDocuments(ctx, bson.M{"userId": n.UserID})
		if err != nil {
			return err
		}
		if count >= int64(quota) {
			return ErrQuota
		}
		_, err = col.InsertOne(ctx, n)
		if mongo.IsDuplicateKeyError(err) {
			return ErrDuplicate
		}
		return err
	})
}

func conditional[T any](ctx context.Context, col *mongo.Collection, scope bson.M, field string, revision int64, changes bson.M) (T, error) {
	filter := make(bson.M, len(scope)+1)
	for key, value := range scope {
		filter[key] = value
	}
	filter[field] = revision
	row, err := decode[T](col.FindOneAndUpdate(ctx, filter, bson.M{"$set": changes, "$inc": bson.M{field: 1}}, options.FindOneAndUpdate().SetReturnDocument(options.After)))
	if errors.Is(err, ErrNotFound) {
		if _, err = decode[bson.M](col.FindOne(ctx, scope, options.FindOne().SetProjection(bson.M{"_id": 1}))); err == nil {
			err = ErrConflict
		}
	}
	return row, err
}

func (s *Store) UpdateNotebook(ctx context.Context, user bson.ObjectID, id string, revision int64, m map[string]string, at time.Time) (Notebook, error) {
	changes := bson.M{"updatedAt": at}
	for k, v := range m {
		changes[k] = v
	}
	return conditional[Notebook](ctx, s.DB.Collection("notebooks"), notebookScope(user, id), "revision", revision, changes)
}
func (s *Store) ReplaceKey(ctx context.Context, user bson.ObjectID, id string, revision int64, e Envelope, at time.Time) (Notebook, error) {
	changes := bson.M{"encryptedNotebookKey": e.Key, "keyNonce": e.Nonce, "kdf": e.KDF, "cryptoVersion": e.Version, "updatedAt": at}
	return conditional[Notebook](ctx, s.DB.Collection("notebooks"), notebookScope(user, id), "keyRevision", revision, changes)
}

func (s *Store) DeleteNotebook(ctx context.Context, user bson.ObjectID, id string) error {
	return s.transaction(ctx, func(ctx context.Context) error {
		result, err := s.DB.Collection("notebooks").DeleteOne(ctx, notebookScope(user, id))
		if err != nil {
			return err
		}
		if result.DeletedCount == 0 {
			return ErrNotFound
		}
		_, err = s.DB.Collection("notes").DeleteMany(ctx, notesScope(user, id))
		return err
	})
}
func (s *Store) parent(ctx context.Context, user bson.ObjectID, id string) error {
	return s.DB.Collection("notebooks").FindOne(ctx, notebookScope(user, id), options.FindOne().SetProjection(bson.M{"_id": 1})).Err()
}
func (s *Store) Notes(ctx context.Context, user bson.ObjectID, id string, after Cursor, limit int) ([]Note, error) {
	if err := s.parent(ctx, user, id); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			err = ErrNotFound
		}
		return nil, err
	}
	return list[Note](ctx, s.DB.Collection("notes"), notesScope(user, id), after, limit, "updatedAt", nil)
}
func (s *Store) Note(ctx context.Context, user bson.ObjectID, id, note string) (Note, error) {
	if err := s.parent(ctx, user, id); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			err = ErrNotFound
		}
		return Note{}, err
	}
	scope := notesScope(user, id)
	scope["_id"] = note
	return decode[Note](s.DB.Collection("notes").FindOne(ctx, scope))
}
func (s *Store) CreateNote(ctx context.Context, n Note, quota int) error {
	return s.transaction(ctx, func(ctx context.Context) error {
		// The parent write serializes quota checks and conflicts with cascade deletion.
		result, err := s.DB.Collection("notebooks").UpdateOne(ctx, notebookScope(n.UserID, n.NotebookID), bson.M{"$inc": bson.M{"noteWrites": 1}})
		if err != nil {
			return err
		}
		if result.MatchedCount == 0 {
			return ErrNotFound
		}
		col := s.DB.Collection("notes")
		count, err := col.CountDocuments(ctx, notesScope(n.UserID, n.NotebookID))
		if err != nil {
			return err
		}
		if count >= int64(quota) {
			return ErrQuota
		}
		_, err = col.InsertOne(ctx, n)
		if mongo.IsDuplicateKeyError(err) {
			return ErrDuplicate
		}
		return err
	})
}
func (s *Store) UpdateNote(ctx context.Context, n Note, revision int64) (Note, error) {
	if err := s.parent(ctx, n.UserID, n.NotebookID); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			err = ErrNotFound
		}
		return Note{}, err
	}
	scope := notesScope(n.UserID, n.NotebookID)
	scope["_id"] = n.ID
	return conditional[Note](ctx, s.DB.Collection("notes"), scope, "revision", revision, bson.M{"ciphertext": n.Ciphertext, "nonce": n.Nonce, "cryptoVersion": n.Version, "updatedAt": n.Updated})
}
func (s *Store) DeleteNote(ctx context.Context, user bson.ObjectID, id, note string, revision int64) error {
	if err := s.parent(ctx, user, id); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			err = ErrNotFound
		}
		return err
	}
	col := s.DB.Collection("notes")
	scope := notesScope(user, id)
	scope["_id"] = note
	scope["revision"] = revision
	result, err := col.DeleteOne(ctx, scope)
	if err != nil {
		return err
	}
	if result.DeletedCount == 1 {
		return nil
	}
	delete(scope, "revision")
	if _, err = decode[bson.M](col.FindOne(ctx, scope, options.FindOne().SetProjection(bson.M{"_id": 1}))); err == nil {
		return ErrConflict
	}
	return err
}
