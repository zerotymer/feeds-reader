import { APP_PASSWORD, DATABASE_PATH } from '$app/env/private';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createAuth } from './auth.ts';
import { openDatabase } from './db.ts';

// Created on first use, because the build also imports this module.
let db: DatabaseSync | undefined;
export function getDb(): DatabaseSync {
	if (!db) {
		mkdirSync(dirname(DATABASE_PATH), { recursive: true });
		db = openDatabase(DATABASE_PATH);
	}
	return db;
}

let auth: ReturnType<typeof createAuth> | undefined;
export const getAuth = () => (auth ??= createAuth(APP_PASSWORD));

export const SESSION_COOKIE = 'session';

/** Parses an id from a URL or form; anything else is undefined. */
export function toId(value: unknown): number | undefined {
	return /^\d{1,15}$/.test(String(value)) ? Number(value) : undefined;
}
