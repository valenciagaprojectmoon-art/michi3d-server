// Eventos del tablero: cada cierto numero de jugadas pasa algo para toda la sala. El creador elige cuales
// y cada cuanto en el lobby. Son sorpresas: el cliente solo anima donde ocurre, sin explicarlas con texto.

import type { GameState } from "./logic.js";
import { HOLE, applyHeal, checkWinner, isBoardFull } from "./logic.js";
import type { BoardEventKind, EventsConfig } from "./protocol.js";

export const EVENT_KINDS: BoardEventKind[] = ["marea", "revuelta", "agujero", "lluvia"];

function int(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(max, Math.max(min, n));
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Recorta lo que manda el cliente: solo eventos que existen, cada 3 a 60 jugadas, curacion de 1 a 3. */
export function sanitizeEventsConfig(raw: unknown): EventsConfig {
  const r = obj(raw);
  const out: EventsConfig = {};
  for (const k of ["marea", "revuelta", "agujero"] as const) {
    if (k in r) out[k] = { cada: int(obj(r[k]).cada, 3, 60, 8) };
  }
  if ("lluvia" in r) {
    const p = obj(r.lluvia);
    out.lluvia = { cada: int(p.cada, 3, 60, 10), cura: int(p.cura, 1, 3, 1) };
  }
  return out;
}

function pick<T>(items: T[], rnd: () => number): T {
  return items[Math.floor(rnd() * items.length)];
}

function occupied(game: GameState): number[] {
  const out: number[] = [];
  game.board.forEach((m, i) => {
    if (m !== null && m !== HOLE) out.push(i);
  });
  return out;
}

/**
 * Aplica un evento al juego. Devuelve el juego nuevo y la casilla afectada (si hay una), o null si el evento
 * no puede hacer nada ahora (por ejemplo, una marea con el tablero vacio).
 * - marea: una ficha al azar desaparece.
 * - revuelta: una ficha al azar pasa a otro jugador (en partidas por equipos, a alguien del otro bando).
 * - agujero: una casilla vacia al azar se vuelve hueco para siempre.
 * - lluvia: todos los jugadores en pie recuperan vida.
 */
export function applyBoardEvent(game: GameState, kind: BoardEventKind, cura = 1, rnd: () => number = Math.random): { game: GameState; index?: number } | null {
  if (game.status.kind !== "playing") return null;

  if (kind === "marea") {
    const occ = occupied(game);
    if (occ.length === 0) return null;
    const index = pick(occ, rnd);
    const board = [...game.board];
    board[index] = null;
    return { game: { ...game, board, lastMoveIndex: game.lastMoveIndex === index ? null : game.lastMoveIndex }, index };
  }

  if (kind === "revuelta") {
    const occ = occupied(game);
    if (occ.length === 0) return null;
    const index = pick(occ, rnd);
    const owner = game.board[index] as number;
    const ownerPlayer = game.players.find((p) => p.id === owner);
    const candidates = game.players.filter((p) => !p.eliminated && p.id !== owner && (ownerPlayer?.team === undefined || p.team !== ownerPlayer.team));
    if (candidates.length === 0) return null;
    const board = [...game.board];
    board[index] = pick(candidates, rnd).id;
    const win = checkWinner(board, game.boardConfig, game.players);
    const status = win ? { kind: "win" as const, playerId: win.playerId, line: win.line, ...(win.team !== undefined ? { team: win.team } : {}) } : game.status;
    return { game: { ...game, board, status }, index };
  }

  if (kind === "agujero") {
    const empty: number[] = [];
    game.board.forEach((m, i) => {
      if (m === null) empty.push(i);
    });
    if (empty.length === 0) return null;
    const index = pick(empty, rnd);
    const board = [...game.board];
    board[index] = HOLE;
    return { game: { ...game, board, status: isBoardFull(board) ? { kind: "draw" } : game.status }, index };
  }

  // lluvia
  let healed = game;
  for (const p of game.players) if (!p.eliminated) healed = applyHeal(healed, p.id, cura);
  return { game: healed };
}
