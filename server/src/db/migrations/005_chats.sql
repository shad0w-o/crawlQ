CREATE TABLE chats (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chats_user ON chats(user_id, updated_at DESC);

-- The sources attached to a chat (the "+" picker). Deleting a source detaches it.
CREATE TABLE chat_sources (
    chat_id INT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    source_id INT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    PRIMARY KEY (chat_id, source_id)
);

-- Messages are stored in user/assistant pairs, after the model has answered.
-- citations is what the answer cited, taken from our rows at answer time: [{ n, title, url }].
-- model is which LLM wrote an assistant message (chat falls back across providers), e.g. "llama-3.3-70b-versatile · Groq".
CREATE TABLE messages (
    id BIGSERIAL PRIMARY KEY,
    chat_id INT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    citations JSONB NOT NULL DEFAULT '[]',
    model TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_messages_chat ON messages(chat_id, id);
