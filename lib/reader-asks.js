import { sql } from './db';

// reader_asks 表（讀者「問 Yoda」）建表＋補欄位，冪等。/api/reader-ask 與 /api/admin-reader-asks 共用。
// UNIQUE (member_id, taipei_date)＝每人每台北日 1 則，由資料庫原子保證，連按兩次也只收一則。
// ★日後要放寬每日則數，得先 DROP 這個 unique 約束，改成計數判斷。
// 2026-12-06 Yoda 定：除了寄信也要存原文，主控台「讀者發問」分頁要看得到 → 補 text 等欄位（舊列 text 為 NULL）。
let ready = null;
export function ensureReaderAsks() {
  if (!ready) {
    ready = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS reader_asks (
        id          bigserial   PRIMARY KEY,
        member_id   text        NOT NULL,
        report_id   text        NOT NULL,
        type        text        NOT NULL,
        text_hash   text        NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now(),
        taipei_date date        NOT NULL,
        UNIQUE (member_id, taipei_date)
      )`;
      await sql`ALTER TABLE reader_asks
        ADD COLUMN IF NOT EXISTS text          text,
        ADD COLUMN IF NOT EXISTS section_label text,
        ADD COLUMN IF NOT EXISTS anchor        text,
        ADD COLUMN IF NOT EXISTS lang          text,
        ADD COLUMN IF NOT EXISTS ua            text,
        ADD COLUMN IF NOT EXISTS status        text NOT NULL DEFAULT '未回',
        ADD COLUMN IF NOT EXISTS replied_at    timestamptz,
        ADD COLUMN IF NOT EXISTS note          text`;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
