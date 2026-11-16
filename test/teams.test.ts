import { RoomManager } from "../src/rooms.js";
import {
  createInitialState, playMove, applyDamage, checkWinner, isTeamGame, eliminationStatus, normalizeBoardConfig, TEAM_COLORS, HOLE, getWinLines,
} from "../src/logic.js";
import type { Player } from "../src/logic.js";
import { sanitizeRoomConfigs } from "../src/sanitize.js";
import { sanitizeEventsConfig, applyBoardEvent } from "../src/events.js";
import { computeOutcomes } from "../src/stats.js";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log((c ? "OK   " : "FAIL ") + m);
  if (!c) fails++;
};

const four = (teams = [0, 0, 1, 1]): Player[] =>
  teams.map((team, id) => ({ id, name: "J" + id, color: TEAM_COLORS[team], eliminated: false, team, turns: 0 }));

// ---- un hueco nunca gana ----
{
  const cfg = normalizeBoardConfig({ size: 3, lineLength: 3, dimensions: 3 });
  const board = new Array(27).fill(null);
  board[0] = HOLE; board[1] = HOLE; board[2] = HOLE;
  ok(checkWinner(board, cfg) === null, "una linea de huecos no es una victoria");
}

// ---- victoria por bando ----
{
  const players = four();
  ok(isTeamGame(players) && !isTeamGame([{ id: 0, name: "A", color: "#f00", eliminated: false }]), "se distingue una partida por equipos de una libre");
  const cfg = normalizeBoardConfig({ size: 3, lineLength: 3, dimensions: 3 });
  const board = new Array(27).fill(null);
  board[0] = 0; board[1] = 1; board[2] = 0; // dos companeros de bando completan una linea juntos
  const w = checkWinner(board, cfg, players);
  ok(!!w && w.team === 0, "dos companeros del mismo bando completan una linea entre los dos");
  board[1] = 2; // ahora la casilla del medio es del bando rival
  ok(checkWinner(board, cfg, players) === null, "una linea mezclada entre bandos no gana");
}

// ---- turnos: alternan bandos y dentro de cada bando se turnan ----
{
  const cfg = { size: 4, lineLength: 4, dimensions: 3 as const, fractalLevel: 0 as const };
  let g = createInitialState(four(), { mode: "none" }, { startingLife: 5 }, cfg);
  const movers: number[] = [];
  for (let i = 0; i < 8; i++) {
    movers.push(g.players[g.currentPlayerIndex].id);
    g = playMove(g, i);
  }
  ok(movers.join(",") === "0,2,1,3,0,2,1,3", `el turno alterna bandos y rota dentro de cada uno (${movers.join(",")})`);
  ok(g.status.kind === "playing", "sin victorias accidentales");
}
{
  // bandos desiguales 2 contra 1: el solitario juega la mitad de los turnos
  const cfg = { size: 4, lineLength: 4, dimensions: 3 as const, fractalLevel: 0 as const };
  let g = createInitialState(four([0, 1, 0, 1]).slice(0, 3), { mode: "none" }, { startingLife: 5 }, cfg);
  const movers: number[] = [];
  for (let i = 0; i < 6; i++) {
    movers.push(g.players[g.currentPlayerIndex].id);
    g = playMove(g, i);
  }
  ok(movers.filter((m) => m === 1).length === 3, `en 2 contra 1 el solitario juega la mitad de los turnos (${movers.join(",")})`);
}

// ---- ganar en equipo con jugadas de los dos companeros ----
{
  const cfg = { size: 3, lineLength: 3, dimensions: 3 as const, fractalLevel: 0 as const };
  let g = createInitialState(four(), { mode: "none" }, { startingLife: 5 }, cfg);
  // orden de turnos: 0,2,1,3,0 -> el bando 0 juega las casillas 0 (J0), 1 (J1) y 2 (J0)
  g = playMove(g, 0); // J0
  g = playMove(g, 9); // J2
  g = playMove(g, 1); // J1
  g = playMove(g, 10); // J3
  g = playMove(g, 2); // J0 cierra la linea 0-1-2 con ayuda de J1
  ok(g.status.kind === "win" && g.status.team === 0, "el bando gana con una linea hecha por dos companeros");
  const outcomes = computeOutcomes(g.status, [
    { id: 0, userId: "a", team: 0 }, { id: 1, userId: "b", team: 0 }, { id: 2, userId: "c", team: 1 }, { id: 3, userId: "d", team: 1 },
  ]);
  ok(outcomes.filter((o) => o.outcome === "win").length === 2 && outcomes.filter((o) => o.outcome === "loss").length === 2, "ganan los dos del bando y pierden los otros dos");
}

// ---- eliminacion por bandos ----
{
  const cfg = { size: 3, lineLength: 3, dimensions: 3 as const, fractalLevel: 0 as const };
  let g = createInitialState(four(), { mode: "none" }, { startingLife: 1 }, cfg);
  g = applyDamage(g, 2, 1);
  ok(g.status.kind === "playing", "con un rival aun en pie la partida sigue");
  g = applyDamage(g, 3, 1);
  ok(g.status.kind === "win_by_elimination" && g.status.team === 0, "si todo el bando rival cae, gana el otro bando");
  ok(eliminationStatus(four().map((p) => ({ ...p, team: undefined }))) === null, "sin equipos y con varios en pie no hay ganador");
}

// ---- sala por equipos: bandos al entrar y asignacion ----
{
  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null, null, true);
  const code = room.code;
  rm.joinRoom(code, "Beto", "s2");
  rm.joinRoom(code, "Caro", "s3");
  rm.joinRoom(code, "Dani", "s4");
  const teams = room.game.players.map((p) => p.team).join("");
  ok(teams === "0101", `al entrar se reparten en los dos bandos (${teams})`);
  ok(room.game.players[1].color === TEAM_COLORS[1] && room.game.players[2].color === TEAM_COLORS[0], "mismo bando, mismo color");
  const r1 = rm.setTeam(code, 0, 2, 1);
  ok(!("error" in r1) && room.game.players[2].team === 1 && room.game.players[2].color === TEAM_COLORS[1], "el creador cambia a alguien de bando");
  ok("error" in rm.setTeam(code, 1, 3, 0), "quien no es el creador no puede cambiar bandos");
  ok("error" in rm.setTeam(code, 0, 0, 7), "un bando que no existe se rechaza");
  const r3 = rm.setTeam(code, 0, 0, 1); // 3 en el bando 1 ya (J1, J2, J3), J0 pasaria a ser el cuarto
  ok("error" in r3, "un bando no admite mas de 3");
  rm.playMove(code, room.game.players[room.game.currentPlayerIndex].id, 5);
  ok("error" in rm.setTeam(code, 0, 3, 0), "tras la primera jugada ya no se cambian los bandos");
  const libre = new RoomManager().createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null);
  ok("error" in new RoomManager().setTeam(libre.room.code, 0, 0, 1), "una sala libre no tiene bandos");
}

// ---- Traicion ----
{
  const cfgOff = sanitizeRoomConfigs({ abilitiesConfig: { traicion: {}, chicharron: { curacion: 2 } }, teamsMode: false });
  ok(!("traicion" in cfgOff.abilitiesConfig), "sin equipos la Traicion se descarta");
  const cfgOn = sanitizeRoomConfigs({ abilitiesConfig: { traicion: {} }, teamsMode: true });
  ok("traicion" in cfgOn.abilitiesConfig, "con equipos la Traicion se admite");

  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, { traicion: {} }, null, null, null, true);
  const code = room.code;
  rm.joinRoom(code, "Beto", "s2");
  ok("error" in rm.useTraicion(code, 0), "el unico de su bando no puede traicionar a nadie");
  rm.joinRoom(code, "Caro", "s3"); // bando 0: Ana y Caro; bando 1: Beto
  const t = rm.useTraicion(code, 0);
  ok(!("error" in t), "con companero, Ana traiciona");
  ok(room.game.players[0].team === 1 && room.game.players[0].color === TEAM_COLORS[1], "Ana cambia de bando y de color");
  ok(room.game.players[room.game.currentPlayerIndex].team === 0, "tras la traicion mueve el bando que ella dejo");

  const libre = new RoomManager();
  const l = libre.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, { chicharron: { curacion: 2 } }, null, null);
  ok("error" in libre.useTraicion(l.room.code, 0), "en una partida libre no existe la Traicion");
}

// ---- eventos del tablero ----
{
  const e = sanitizeEventsConfig({ marea: { cada: 0 }, lluvia: { cada: 999, cura: 50 }, ruina: { cada: 4 } });
  ok(e.marea?.cada === 3 && e.lluvia?.cada === 60 && e.lluvia?.cura === 3 && !("ruina" in e), "los eventos se recortan y los inventados se descartan");
  ok(Object.keys(sanitizeEventsConfig(undefined)).length === 0, "sin eventos configurados no hay ninguno");

  const cfg = { size: 3, lineLength: 3, dimensions: 3 as const, fractalLevel: 0 as const };
  let g = createInitialState(four(), { mode: "none" }, { startingLife: 5 }, cfg);
  ok(applyBoardEvent(g, "marea") === null, "una marea con el tablero vacio no hace nada");
  g = playMove(g, 13); // ficha de J0
  const m = applyBoardEvent(g, "marea", 1, () => 0);
  ok(!!m && m.index === 13 && m.game.board[13] === null, "la marea borra una ficha");
  const r = applyBoardEvent(g, "revuelta", 1, () => 0);
  ok(!!r && r.index === 13 && r.game.board[13] !== 0 && r.game.players[r.game.board[13] as number].team !== 0, "la revuelta pasa la ficha a alguien del otro bando");
  const a = applyBoardEvent(g, "agujero", 1, () => 0);
  ok(!!a && a.game.board[a.index!] === HOLE, "el agujero convierte una casilla vacia en hueco");
  const damaged = { ...g, currentLife: { ...g.currentLife, 0: 2, 2: 1 } };
  const l = applyBoardEvent(damaged, "lluvia", 2);
  ok(!!l && l.game.currentLife[0] === 4 && l.game.currentLife[2] === 3, "la lluvia cura a todos");

  // sala: cada 3 jugadas salta la marea
  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null, null, false, { marea: { cada: 3 } });
  rm.joinRoom(room.code, "Beto", "s2");
  const seen: string[] = [];
  for (const idx of [0, 13, 26]) {
    const res = rm.playMove(room.code, room.game.players[room.game.currentPlayerIndex].id, idx);
    if (!("error" in res)) seen.push(res.events.map((x) => x.kind).join("+") || "-");
  }
  ok(seen.join("|") === "-|-|marea", `la marea salta en la tercera jugada (${seen.join("|")})`);
  ok(room.game.board.filter((x) => x !== null && x !== HOLE).length === 2, "y se llevo una ficha");
}

console.log(fails ? `\n${fails} FALLO(S)` : "\nTEAMS OK");
process.exit(fails ? 1 : 0);
