import { RoomManager } from "../src/rooms.js";
import { REACTIONS } from "../src/protocol.js";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log((c ? "OK   " : "FAIL ") + m);
  if (!c) fails++;
};

ok(REACTIONS.length === 8, "hay 8 reacciones");

// ---- sala libre ----
{
  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null);
  rm.joinRoom(room.code, "Beto", "s2");
  const t0 = 1_000_000;
  const r = rm.reactionTargets(room.code, "s1", "risa", false, t0);
  ok(!!r && r.recipients.length === 2 && r.payload.playerId === 0 && r.payload.index === undefined, "una reaccion llega a toda la sala; sin fichas puestas no hay casilla de anclaje");
  ok(rm.reactionTargets(room.code, "s1", "fuego", false, t0 + 500) === null, "reaccionar dos veces en menos de 1,2 s se rechaza");
  ok(rm.reactionTargets(room.code, "s1", "fuego", false, t0 + 1300) !== null, "pasado el limite se admite otra");
  ok(rm.reactionTargets(room.code, "s2", "fuego", false, t0 + 600) !== null, "el limite es por jugador");
  ok(rm.reactionTargets(room.code, "s1", "inventada" as never, false, t0 + 9000) === null, "una reaccion que no existe se rechaza");
  ok(rm.reactionTargets(room.code, "nadie", "risa", false, t0 + 9000) === null, "quien no esta en la sala no puede reaccionar");

  // el globo sale sobre la ultima casilla del jugador
  rm.playMove(room.code, 0, 13);
  const a = rm.reactionTargets(room.code, "s1", "ojo", false, t0 + 20_000);
  ok(!!a && a.payload.index === 13, "el globo se ancla a la ultima casilla que puso el jugador");
  rm.playMove(room.code, 1, 5);
  const b = rm.reactionTargets(room.code, "s2", "ojo", false, t0 + 20_000);
  ok(!!b && b.payload.index === 5, "cada jugador usa su propia ultima casilla");
}

// ---- por equipos ----
{
  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null, null, true);
  rm.joinRoom(room.code, "Beto", "s2");
  rm.joinRoom(room.code, "Caro", "s3");
  rm.joinRoom(room.code, "Dani", "s4"); // bandos: Ana y Caro / Beto y Dani
  const t0 = 2_000_000;
  const all = rm.reactionTargets(room.code, "s1", "calavera", false, t0);
  ok(!!all && all.recipients.length === 4, "sin marcar solo bando, la ven los cuatro");
  const mine = rm.reactionTargets(room.code, "s3", "daga", true, t0);
  const names = mine ? mine.recipients.map((p) => p.name).sort().join(",") : "";
  ok(names === "Ana,Caro", `con solo bando, la ven solo los de su bando (${names})`);
  rm.disconnectBySocketId("s1");
  const mine2 = rm.reactionTargets(room.code, "s3", "rayo", true, t0 + 2000);
  ok(!!mine2 && mine2.recipients.map((p) => p.name).join(",") === "Caro", "los desconectados no reciben nada");
}

// ---- solo bando en una sala libre no restringe ----
{
  const rm = new RoomManager();
  const { room } = rm.createRoom("Ana", "s1", { mode: "none" }, { startingLife: 10 }, {}, null, null);
  rm.joinRoom(room.code, "Beto", "s2");
  const r = rm.reactionTargets(room.code, "s1", "corona", true, 3_000_000);
  ok(!!r && r.recipients.length === 2, "en una sala libre no hay bandos: solo bando equivale a todos");
}

console.log(fails ? `\n${fails} FALLO(S)` : "\nREACTIONS OK");
process.exit(fails ? 1 : 0);
