/**
 * Lógica pura del juego "Michi Súper-Bidimensional" (Tres en raya en cubo 3x3x3).
 * Sin dependencias de UI ni de motor 3D: solo estructuras de datos y funciones.
 */

// ---------- Tipos base ----------

/** Coordenada dentro del cubo, cada eje en [0, 2]. */
export interface Coord {
  x: number;
  y: number;
  z: number;
  w: number; // cuarta dimensión (siempre 0 en 3D)
  v?: number; // quinta dimensión (siempre 0 salvo en 5D)
}

/** Marca de un jugador. null = casilla vacía. */
export type Mark = number | null; // índice de jugador (0, 1, 2...) o null

/** Definición de un jugador. */
export interface Player {
  id: number;
  name: string;
  color: string; // color hex para su marca
  eliminated: boolean; // true si llegó a 0 vidas en modo Vida (nunca vuelve a jugar en esta partida)
  team?: number; // bando (0 o 1) en partidas por equipos; ausente en las partidas libres. Mismo color = mismo bando
  turns?: number; // turnos que lleva jugados (solo por equipos): sirve para que dentro de un bando se turnen por igual
}

/** Tablero: size³ casillas indexadas linealmente (27 por defecto). */
export type Board = Mark[];

/** Una línea ganadora es una lista de `lineLength` índices lineales del tablero (3 por defecto). */
export type WinLine = number[];

export const SIZE = 3; // dimensión por defecto del cubo
export const CELL_COUNT = SIZE * SIZE * SIZE; // 27 (cubo por defecto)

// ---------- Configuración del tablero (por partida) ----------

/** Límites razonables: de 2 (jugable) a 6 (216 casillas, aún cómodo de ver y de calcular). */
export const MIN_BOARD_SIZE = 2;
export const MAX_BOARD_SIZE = 6; // en 3D (216 casillas)
export const MAX_BOARD_SIZE_4D = 6; // en 4D (1296 casillas: calcular sus líneas cuesta menos de 0,1 s; dibujarlas es lo pesado)
export const MIN_DIMENSIONS = 3;
export const MAX_DIMENSIONS = 5;

// La categoría 5D tiene reglas propias: tablero más pequeño (4 por lado son 1024 casillas) y líneas de 3 como mínimo,
// porque con cinco ejes cada casilla pertenece a muchísimas líneas y las líneas cortas se ganan en dos jugadas.
export const MIN_BOARD_SIZE_5D = 3;
export const MAX_BOARD_SIZE_5D = 4;
export const MIN_LINE_LENGTH_5D = 3;

/** Tamaño máximo según las dimensiones: un hipercubo crece muy rápido (n elevado a 4). */
export function maxBoardSize(dimensions: number): number {
  return dimensions === 5 ? MAX_BOARD_SIZE_5D : dimensions === 4 ? MAX_BOARD_SIZE_4D : MAX_BOARD_SIZE;
}
export const MIN_LINE_LENGTH = 2;

export interface BoardConfig {
  size: number; // casillas por lado (size^dimensions casillas en total)
  lineLength: number; // casillas en raya necesarias para ganar (nunca mayor que size)
  dimensions: 3 | 4 | 5; // 3 = cubo, 4 = hipercubo (size cubos, uno por cada valor de w), 5 = categoría 5D (una tabla de size×size cubos: w en columnas, v en filas)
  fractalLevel: 0 | 1 | 2; // 0 = tablero normal; 1 o 2 = esponja fractal (tipo Menger) con huecos; entonces size = 3^nivel
}

export const DEFAULT_BOARD_CONFIG: BoardConfig = { size: 3, lineLength: 3, dimensions: 3, fractalLevel: 0 };

/** Valor de una casilla que es un HUECO del fractal: no es de nadie y nadie puede ocuparla (distinto de null, que es "vacía"). */
export const HOLE = -1;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Valida y corrige una configuración (el servidor NUNCA se fía de lo que manda el cliente):
 * 3 o 4 dimensiones, tamaño entre 2 y 6 (3D) o entre 2 y 4 (4D), línea entre 2 y el tamaño. Lo que falte usa el valor por defecto (3).
 */
export function normalizeBoardConfig(input?: Partial<BoardConfig> | null): BoardConfig {
  const dimensions: 3 | 4 | 5 = input?.dimensions === 5 ? 5 : input?.dimensions === 4 ? 4 : 3; // 3D, 4D o 5D: cualquier otra cosa vuelve a 3D
  let fractalLevel: 0 | 1 | 2 = input?.fractalLevel === 1 || input?.fractalLevel === 2 ? input.fractalLevel : 0;
  if (dimensions >= 4 && fractalLevel === 2) fractalLevel = 1; // el nivel 2 en 4D tendría 5184 casillas (y en 5D 59049): demasiado para dibujarlo
  // En un fractal el tamaño lo manda el nivel (3 o 9 por lado); en un tablero normal lo elige el creador.
  const minSize = dimensions === 5 ? MIN_BOARD_SIZE_5D : MIN_BOARD_SIZE;
  const minLine = dimensions === 5 ? MIN_LINE_LENGTH_5D : MIN_LINE_LENGTH;
  const size = fractalLevel > 0 ? 3 ** fractalLevel : clampInt(input?.size, DEFAULT_BOARD_CONFIG.size, minSize, maxBoardSize(dimensions));
  let lineLength = clampInt(input?.lineLength, DEFAULT_BOARD_CONFIG.lineLength, minLine, size);
  // Los huecos cortan las líneas: si con esta longitud no existe ninguna línea posible, nadie podría ganar nunca. Se acorta hasta que haya alguna.
  if (fractalLevel > 0) {
    while (lineLength > minLine && getWinLines({ size, lineLength, dimensions, fractalLevel }).length === 0) lineLength--;
  }
  return { size, lineLength, dimensions, fractalLevel };
}

// ---------- Fractal (esponja de Menger generalizada) ----------

/**
 * ¿Existe esta casilla en el fractal? Regla de Menger aplicada a CADA escala: en cada cifra en base 3 de las coordenadas,
 * se quitan las casillas en las que casi todas las coordenadas valen 1 (la del medio). En 3D se quitan las que tienen 2 o más
 * coordenadas en el medio (queda la esponja clásica: 20 de 27 en el nivel 1, 400 de 729 en el 2). En 4D, las que tienen 3 o más
 * (quedan 72 de 81 en el nivel 1).
 */
export function isFractalCellPresent(c: Coord, level: number, dimensions: number): boolean {
  const coords = dimensions === 5 ? [c.x, c.y, c.z, c.w, c.v ?? 0] : dimensions === 4 ? [c.x, c.y, c.z, c.w] : [c.x, c.y, c.z];
  const maxMiddles = dimensions - 2;
  for (let scale = 0; scale < level; scale++) {
    const unit = 3 ** scale;
    let middles = 0;
    for (const v of coords) if (Math.floor(v / unit) % 3 === 1) middles++;
    if (middles > maxMiddles) return false;
  }
  return true;
}

/** Cuántas casillas quedan en el nivel 1 (20 en 3D, 72 en 4D). */
export function fractalCellsPerLevel(dimensions: number): number {
  let n = 0;
  const size = 3;
  for (let i = 0; i < size ** dimensions; i++) if (isFractalCellPresent(indexToCoord(i, size), 1, dimensions)) n++;
  return n;
}

/** Dimensión fractal aproximada: ln(casillas por nivel) / ln(3). Unos 2,73 en 3D, 3,89 en 4D y 4,96 en 5D. */
export function fractalDimension(dimensions: number): number {
  return Math.log(fractalCellsPerLevel(dimensions)) / Math.log(3);
}

// ---------- Conversión de coordenadas ----------

/** Convierte coordenada 3D a índice lineal 0..26. */
export function coordToIndex(c: Coord, size: number = SIZE): number {
  return c.x + c.y * size + c.z * size * size + c.w * size * size * size + (c.v ?? 0) * size * size * size * size;
}

/** Convierte índice lineal a coordenada 3D. */
export function indexToCoord(i: number, size: number = SIZE): Coord {
  const x = i % size;
  const y = Math.floor(i / size) % size;
  const z = Math.floor(i / (size * size)) % size;
  const w = Math.floor(i / (size * size * size)) % size; // 0 en 3D porque i < size³
  const v = Math.floor(i / (size * size * size * size)); // 0 salvo en 5D
  return { x, y, z, w, v };
}

// ---------- Precálculo de líneas ganadoras ----------

/**
 * Genera todas las líneas rectas válidas de 3 casillas dentro del cubo 3x3x3.
 *
 * Definición formal: una línea válida es una secuencia de 3 puntos
 * {(x0,y0,z0), (x0+dx,y0+dy,z0+dz), (x0+2dx,y0+2dy,z0+2dz)}
 * donde cada componente de (dx,dy,dz) ∈ {-1, 0, 1}, el vector dirección
 * no es (0,0,0), y los 3 puntos caen dentro de [0,2] en cada eje.
 *
 * Esto cubre, por construcción:
 * - Líneas rectas en cada una de las 3 capas por eje (filas, columnas, diagonales de capa)
 * - Líneas rectas "verticales" que atraviesan las 3 capas
 * - Las 4 diagonales espaciales del cubo completo
 * - Diagonales de las "capas diagonales" (planos internos)
 *
 * Se generan combinaciones con dirección canonicalizada (evitando duplicar
 * la misma línea en sentido inverso) usando un Set de líneas normalizadas.
 */
export function computeWinLines(size: number = SIZE, lineLength: number = SIZE, dimensions: number = 3, fractalLevel: number = 0): WinLine[] {
  // Cada eje extra (w en 4D, v en 5D) solo se mueve si la partida tiene esa dimensión.
  const range = (on: boolean) => (on ? [-1, 0, 1] : [0]);
  const wRange = range(dimensions >= 4);
  const vRange = range(dimensions === 5);
  const wCount = dimensions >= 4 ? size : 1;
  const vCount = dimensions === 5 ? size : 1;
  const directions: Coord[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const dw of wRange) {
          for (const dv of vRange) {
            if (dx === 0 && dy === 0 && dz === 0 && dw === 0 && dv === 0) continue;
            directions.push({ x: dx, y: dy, z: dz, w: dw, v: dv });
          }
        }
      }
    }
  }

  const seen = new Set<string>();
  const lines: WinLine[] = [];

  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      for (let z = 0; z < size; z++) {
        for (let w = 0; w < wCount; w++) {
          for (let v = 0; v < vCount; v++) {
            for (const d of directions) {
              const idxs: number[] = [];
              let inside = true;
              for (let step = 0; step < lineLength; step++) {
                const p: Coord = { x: x + step * d.x, y: y + step * d.y, z: z + step * d.z, w: w + step * d.w, v: v + step * (d.v ?? 0) };
                if (!inBounds(p, size)) {
                  inside = false;
                  break;
                }
                idxs.push(coordToIndex(p, size));
              }
              if (!inside) continue;

              // La misma línea se encuentra desde sus dos extremos: se deduplica por el conjunto de índices.
              const key = [...idxs].sort((a, b) => a - b).join("-");
              if (!seen.has(key)) {
                seen.add(key);
                lines.push(idxs);
              }
            }
          }
        }
      }
    }
  }

  // En un fractal una línea solo vale si NINGUNA de sus casillas es un hueco.
  if (fractalLevel > 0) {
    return lines.filter((line) => line.every((i) => isFractalCellPresent(indexToCoord(i, size), fractalLevel, dimensions)));
  }
  return lines;
}

function inBounds(c: Coord, size: number): boolean {
  const v = c.v ?? 0;
  return c.x >= 0 && c.x < size && c.y >= 0 && c.y < size && c.z >= 0 && c.z < size && c.w >= 0 && c.w < size && v >= 0 && v < size;
}

// Caché: calcular las líneas de un cubo grande no es gratis y checkWinner se llama en cada jugada.
const MAX_CACHED_CONFIGS = 8;
const winLinesCache = new Map<string, WinLine[]>();

/** Solo para pruebas: cuántas configuraciones hay en la caché. */
export function winLinesCacheSize(): number {
  return winLinesCache.size;
}

/** Líneas ganadoras de una configuración, calculadas una sola vez. */
export function getWinLines(config: BoardConfig = DEFAULT_BOARD_CONFIG): WinLine[] {
  const key = `${config.dimensions}:${config.size}:${config.lineLength}:${config.fractalLevel ?? 0}`;
  let lines = winLinesCache.get(key);
  if (!lines) {
    lines = computeWinLines(config.size, config.lineLength, config.dimensions, config.fractalLevel ?? 0);
    // Un hipercubo de 6 con línea 2 tiene más de 32.000 líneas: la caché guarda solo las configuraciones usadas hace poco.
    if (winLinesCache.size >= MAX_CACHED_CONFIGS) winLinesCache.delete(winLinesCache.keys().next().value as string);
    winLinesCache.set(key, lines);
  } else {
    winLinesCache.delete(key); // se vuelve a insertar para que cuente como usada hace poco
    winLinesCache.set(key, lines);
  }
  return lines;
}

/** Líneas del cubo por defecto (3x3x3, 3 en raya): 49. */
export const WIN_LINES: WinLine[] = getWinLines(DEFAULT_BOARD_CONFIG);

// ---------- Estado y reglas del juego ----------

export type GameStatus =
  | { kind: "playing" }
  | { kind: "win"; playerId: number; line: WinLine; team?: number }
  | { kind: "win_by_elimination"; playerId: number; team?: number } // ganó porque todos los demás quedaron eliminados
  | { kind: "draw" }
  | { kind: "ended_by_host" }; // el creador de la sala terminó la partida manualmente

/** Qué pasa cuando se acaba el tiempo de un turno. */
export type TimeoutAction = "skip_turn" | "random_move";

/**
 * Configuración de tiempo de la partida, fijada por el creador al armar la sala.
 * "life" ya no trae su propio contador de vidas - resta directamente del sistema
 * de vida global (LifeConfig/currentLife/maxLife abajo), que existe siempre.
 */
export type TimerConfig =
  | { mode: "none" } // sin límite de tiempo, como el juego original
  | { mode: "turn"; secondsPerTurn: number; onTimeout: TimeoutAction }
  | { mode: "life"; secondsPerTurn: number; onTimeout: TimeoutAction; damageOnTimeout: number };

/**
 * Configuración de vida de la partida. A diferencia del timer, esto SIEMPRE está
 * presente - toda partida tiene vida configurada por el creador, independiente
 * de si hay límite de tiempo o no. Habilidades como Chicharrón, Goyslop o Balanza
 * operan sobre este sistema, no sobre el timer.
 */
export interface LifeConfig {
  startingLife: number; // vida (y vida máxima) con la que arranca cada jugador
}

export interface GameState {
  board: Board;
  lastMoveIndex: number | null; // última casilla puesta o cambiada (para resaltarla en pantalla); null al empezar
  players: Player[];
  currentPlayerIndex: number;
  status: GameStatus;
  timerConfig: TimerConfig;
  lifeConfig: LifeConfig;
  boardConfig: BoardConfig; // dimensión del cubo y de la línea ganadora de ESTA partida
  currentLife: Record<number, number>; // vida actual por playerId
  maxLife: Record<number, number>; // vida máxima por playerId (Goyslop puede reducirla)
  turnStartedAt: number; // timestamp (ms) de cuándo empezó el turno actual, para calcular tiempo restante
}

export function createEmptyBoard(size: number = SIZE, dimensions: number = 3, fractalLevel: number = 0): Board {
  const board: Board = new Array(size ** dimensions).fill(null);
  if (fractalLevel > 0) {
    // Los huecos se marcan con HOLE: así playMove los rechaza como "ocupados", la jugada al azar no los elige y el empate no los cuenta.
    for (let i = 0; i < board.length; i++) if (!isFractalCellPresent(indexToCoord(i, size), fractalLevel, dimensions)) board[i] = HOLE;
  }
  return board;
}

export const DEFAULT_PLAYERS: Player[] = [
  { id: 0, name: "Jugador 1", color: "#ff5c5c", eliminated: false },
  { id: 1, name: "Jugador 2", color: "#5c9dff", eliminated: false },
];

export const DEFAULT_LIFE_CONFIG: LifeConfig = { startingLife: 3 };

export function createInitialState(
  players: Player[] = DEFAULT_PLAYERS,
  timerConfig: TimerConfig = { mode: "none" },
  lifeConfig: LifeConfig = DEFAULT_LIFE_CONFIG,
  boardConfigInput: Partial<BoardConfig> | null = DEFAULT_BOARD_CONFIG
): GameState {
  const boardConfig = normalizeBoardConfig(boardConfigInput);
  const currentLife: Record<number, number> = {};
  const maxLife: Record<number, number> = {};
  for (const p of players) {
    currentLife[p.id] = lifeConfig.startingLife;
    maxLife[p.id] = lifeConfig.startingLife;
  }
  return {
    board: createEmptyBoard(boardConfig.size, boardConfig.dimensions, boardConfig.fractalLevel),
    lastMoveIndex: null,
    players,
    currentPlayerIndex: 0,
    status: { kind: "playing" },
    timerConfig,
    lifeConfig,
    boardConfig,
    currentLife,
    maxLife,
    turnStartedAt: Date.now(),
  };
}

/**
 * Revisa el tablero completo contra todas las líneas precalculadas.
 * Devuelve la primera línea ganadora encontrada (y el jugador dueño de ella),
 * o null si nadie ha ganado todavía.
 *
 * Es función pura y reutilizable: no muta el tablero, solo lo lee.
 */
/** Colores de los dos bandos: mismo color = mismo equipo. */
export const TEAM_COLORS = ["#ff5c5c", "#5c9dff"];

/** true si la partida es por equipos (todos los jugadores llevan bando). */
export function isTeamGame(players: Player[]): boolean {
  return players.some((p) => p.team !== undefined);
}

export function checkWinner(
  board: Board,
  config: BoardConfig = DEFAULT_BOARD_CONFIG,
  players: Player[] = []
): { playerId: number; line: WinLine; team?: number } | null {
  const teams = isTeamGame(players);
  const teamOf = (id: number) => players.find((p) => p.id === id)?.team;
  for (const line of getWinLines(config)) {
    const first = board[line[0]];
    // Un hueco (fractal o nacido en plena partida) nunca es de nadie: una linea de huecos no gana.
    if (first === null || first === HOLE) continue;
    if (teams) {
      const t = teamOf(first);
      if (t === undefined) continue;
      if (line.every((i) => { const m = board[i]; return m !== null && m !== HOLE && teamOf(m) === t; })) {
        return { playerId: first, line, team: t };
      }
    } else if (line.every((i) => board[i] === first)) {
      return { playerId: first, line };
    }
  }
  return null;
}

export function isBoardFull(board: Board): boolean {
  return board.every((cell) => cell !== null);
}

/**
 * Calcula el índice (en `players`) del siguiente jugador que debería jugar,
 * empezando a buscar después de `fromIndex` y saltándose jugadores eliminados.
 * `excludeIds` permite además saltarse temporalmente jugadores desconectados
 * (ver rooms.ts, que sí conoce el estado de conexión).
 *
 * Devuelve null si no queda ningún jugador elegible (caso borde: todos eliminados
 * o todos desconectados a la vez, que no debería ocurrir en la práctica pero
 * se maneja explícitamente para no dividir por cero ni entrar en loop infinito).
 */
export function nextEligiblePlayerIndex(
  players: Player[],
  fromIndex: number,
  excludeIds: Set<number> = new Set()
): number | null {
  if (isTeamGame(players)) {
    // Por equipos los turnos alternan entre bandos, y dentro de cada bando juega quien lleva menos turnos
    // (a igualdad, el de menor id): asi nadie se queda sin jugar aunque los bandos sean desiguales.
    const eligible = (p: Player) => !p.eliminated && !excludeIds.has(p.id);
    const curTeam = players[fromIndex]?.team;
    const pick = (team: number | undefined) =>
      players.filter((p) => p.team === team && eligible(p)).sort((a, b) => (a.turns ?? 0) - (b.turns ?? 0) || a.id - b.id)[0];
    const chosen = pick(curTeam === 0 ? 1 : 0) ?? pick(curTeam);
    return chosen ? players.indexOf(chosen) : null;
  }
  for (let step = 1; step <= players.length; step++) {
    const candidateIndex = (fromIndex + step) % players.length;
    const candidate = players[candidateIndex];
    if (!candidate.eliminated && !excludeIds.has(candidate.id)) {
      return candidateIndex;
    }
  }
  return null;
}

/** Suma un turno jugado al jugador (solo importa en partidas por equipos; en las libres devuelve el mismo array). */
export function bumpTurns(players: Player[], playerId: number): Player[] {
  if (!isTeamGame(players)) return players;
  return players.map((p) => (p.id === playerId ? { ...p, turns: (p.turns ?? 0) + 1 } : p));
}

/**
 * Si tras una eliminación solo queda un jugador no eliminado, ese jugador
 * gana automáticamente (no tiene sentido seguir jugando solo contra el tablero).
 * Devuelve su id, o null si quedan 2+ jugadores activos (la partida sigue).
 */
export function checkWinByElimination(players: Player[]): number | null {
  const active = players.filter((p) => !p.eliminated);
  if (active.length === 1 && players.length > 1) {
    return active[0].id;
  }
  return null;
}

/**
 * Estado de victoria por eliminacion: en una partida libre gana el unico que queda en pie; por equipos gana el bando
 * cuando todos los que siguen en pie son suyos. null si la partida sigue.
 */
export function eliminationStatus(players: Player[]): GameStatus | null {
  if (players.length <= 1) return null;
  const active = players.filter((p) => !p.eliminated);
  if (active.length === 0) return null;
  if (isTeamGame(players)) {
    const t = active[0].team;
    return active.every((p) => p.team === t) ? { kind: "win_by_elimination", playerId: active[0].id, team: t } : null;
  }
  return active.length === 1 ? { kind: "win_by_elimination", playerId: active[0].id } : null;
}

/**
 * Cambia el dueño de una casilla YA OCUPADA a `newOwnerId` (usado por la
 * habilidad Malversión de Fondos). A diferencia de playMove, no valida que la
 * casilla esté vacía - al contrario, se usa exactamente cuando SÍ está ocupada.
 * El llamador (rooms.ts / abilities.ts) es responsable de validar que la
 * casilla objetivo pertenezca a otro jugador, no a quien usa la habilidad.
 *
 * Revisa victoria/empate con las mismas reglas que playMove: si el cambio de
 * dueño completa una línea, se declara ganador; si el tablero queda lleno sin
 * ganador, empate.
 *
 * `advanceTurn` (default true, para no romper el uso existente) controla si
 * el turno avanza al siguiente jugador tras el cambio. Se pasa `false` cuando
 * el llamador (típicamente useMalversionFondos con el sistema de Shuffle
 * activo) decide que este uso no debe consumir el turno - en ese caso el
 * cambio de casilla y la revisión de victoria/empate ocurren igual, pero
 * currentPlayerIndex se queda como estaba.
 */
export function overwriteCell(
  state: GameState,
  index: number,
  newOwnerId: number,
  disconnectedIds: Set<number> = new Set(),
  advanceTurn: boolean = true
): GameState {
  if (state.status.kind !== "playing") return state;
  if (index < 0 || index >= state.board.length) return state;
  if (state.board[index] === null || state.board[index] === HOLE) return state; // solo para casillas YA ocupadas (ni vacías ni huecos)

  const board = [...state.board];
  board[index] = newOwnerId;

  const win = checkWinner(board, state.boardConfig, state.players);
  let status: GameStatus;
  if (win) {
    status = { kind: "win", playerId: win.playerId, line: win.line, ...(win.team !== undefined ? { team: win.team } : {}) };
  } else if (isBoardFull(board)) {
    status = { kind: "draw" };
  } else {
    status = { kind: "playing" };
  }

  const players = advanceTurn ? bumpTurns(state.players, state.players[state.currentPlayerIndex].id) : state.players;
  let nextIndex = state.currentPlayerIndex;
  if (advanceTurn && status.kind === "playing") {
    const next = nextEligiblePlayerIndex(players, state.currentPlayerIndex, disconnectedIds);
    if (next !== null) nextIndex = next;
  }

  return {
    ...state,
    lastMoveIndex: index,
    board,
    status,
    players,
    currentPlayerIndex: nextIndex,
    turnStartedAt: advanceTurn ? Date.now() : state.turnStartedAt,
  };
}

/**
 * Aplica daño a un jugador: resta de currentLife, sin bajar de 0. Si currentLife
 * llega a 0, marca al jugador como eliminated (mismo mecanismo que el modo Vida
 * del timer) y evalúa victoria por eliminación. `amount` negativo o cero no hace nada.
 */
export function applyDamage(state: GameState, playerId: number, amount: number): GameState {
  if (amount <= 0) return state;
  const current = state.currentLife[playerId] ?? 0;
  const newLife = Math.max(0, current - amount);
  const currentLife = { ...state.currentLife, [playerId]: newLife };

  let players = state.players;
  let status = state.status;
  if (newLife <= 0) {
    players = state.players.map((p) => (p.id === playerId ? { ...p, eliminated: true } : p));
    const elim = eliminationStatus(players);
    if (elim) status = elim;
  }

  return { ...state, currentLife, players, status };
}

/**
 * Cura a un jugador: suma a currentLife, sin superar su maxLife actual.
 * `amount` negativo o cero no hace nada. No revive a un jugador ya eliminado
 * (curar no deshace una eliminación ya ocurrida - es una decisión de diseño
 * conservadora: la eliminación es un evento de la partida, no solo un número).
 */
export function applyHeal(state: GameState, playerId: number, amount: number): GameState {
  if (amount <= 0) return state;
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.eliminated) return state;
  const current = state.currentLife[playerId] ?? 0;
  const max = state.maxLife[playerId] ?? 0;
  const newLife = Math.min(max, current + amount);
  return { ...state, currentLife: { ...state.currentLife, [playerId]: newLife } };
}

/**
 * Reduce la vida MÁXIMA de un jugador (Goyslop). Si currentLife queda por encima
 * del nuevo máximo, se recorta también (no puedes tener más vida actual que máxima).
 * Ese recorte puede ser letal por sí mismo si el nuevo máximo llega a 0 o menos.
 */
export function reduceMaxLife(state: GameState, playerId: number, amount: number): GameState {
  if (amount <= 0) return state;
  const currentMax = state.maxLife[playerId] ?? 0;
  const newMax = Math.max(0, currentMax - amount);
  const maxLife = { ...state.maxLife, [playerId]: newMax };

  const currentLifeValue = state.currentLife[playerId] ?? 0;
  if (currentLifeValue > newMax) {
    // El recorte de vida máxima empuja hacia abajo también la vida actual;
    // reutilizamos applyDamage para no duplicar la lógica de eliminación/victoria.
    const clampedState = { ...state, maxLife };
    return applyDamage(clampedState, playerId, currentLifeValue - newMax);
  }

  return { ...state, maxLife };
}

/**
 * Balanza: promedia la vida actual de todos los jugadores NO eliminados (ceil),
 * y todos quedan con ese mismo valor (nunca por encima de su propio máximo
 * individual). Los jugadores eliminados no participan del promedio ni lo reciben.
 * Si el promedio resultante es 0, cualquiera que quede en 0 se marca eliminado,
 * igual que con cualquier otro daño.
 */
export function applyBalance(state: GameState): GameState {
  const activePlayers = state.players.filter((p) => !p.eliminated);
  if (activePlayers.length === 0) return state;

  const total = activePlayers.reduce((sum, p) => sum + (state.currentLife[p.id] ?? 0), 0);
  const averaged = Math.ceil(total / activePlayers.length);

  // Primero fijamos a todos el mismo valor (clamped a su propio máximo individual).
  let currentLife = { ...state.currentLife };
  for (const p of activePlayers) {
    const max = state.maxLife[p.id] ?? 0;
    currentLife[p.id] = Math.min(averaged, max);
  }
  let nextState: GameState = { ...state, currentLife };

  // Luego, cualquiera que haya quedado en 0 se procesa como una eliminación normal
  // (reutilizando applyDamage con amount=0 no serviría porque ya está en 0 y esa función
  // ignora amount<=0; en su lugar marcamos eliminados directamente aquí, es más claro
  // que forzar el paso por applyDamage con un valor artificial).
  let players = nextState.players;
  let status = nextState.status;
  for (const p of activePlayers) {
    if (currentLife[p.id] <= 0) {
      players = players.map((pl) => (pl.id === p.id ? { ...pl, eliminated: true } : pl));
    }
  }
  if (players !== nextState.players) {
    const elim = eliminationStatus(players);
    if (elim) status = elim;
  }

  return { ...nextState, players, status };
}

/**
 * Aplica una jugada: coloca la marca del jugador actual en `index` si es válida.
 * Devuelve un nuevo GameState (inmutable) sin mutar el original.
 * Si la jugada no es válida (fuera de juego, casilla ocupada, partida terminada),
 * devuelve el mismo estado sin cambios.
 */
export function playMove(state: GameState, index: number, disconnectedIds: Set<number> = new Set()): GameState {
  if (state.status.kind !== "playing") return state;
  if (index < 0 || index >= state.board.length) return state;
  if (state.board[index] !== null) return state;

  const board = [...state.board];
  board[index] = state.players[state.currentPlayerIndex].id;

  const win = checkWinner(board, state.boardConfig, state.players);
  let status: GameStatus;
  if (win) {
    status = { kind: "win", playerId: win.playerId, line: win.line, ...(win.team !== undefined ? { team: win.team } : {}) };
  } else if (isBoardFull(board)) {
    status = { kind: "draw" };
  } else {
    status = { kind: "playing" };
  }

  const players = bumpTurns(state.players, state.players[state.currentPlayerIndex].id);
  let nextIndex = state.currentPlayerIndex;
  if (status.kind === "playing") {
    const next = nextEligiblePlayerIndex(players, state.currentPlayerIndex, disconnectedIds);
    // Si no queda nadie elegible (todos desconectados a la vez), nos quedamos donde estábamos;
    // el servidor reintentará cuando alguien vuelva a conectarse.
    if (next !== null) nextIndex = next;
  }

  return {
    ...state,
    lastMoveIndex: index,
    board,
    status,
    players,
    currentPlayerIndex: nextIndex,
    turnStartedAt: Date.now(),
  };
}

/**
 * Reinicia la partida: tablero vacío, nadie eliminado, vida restaurada al valor
 * inicial configurado, mismos timerConfig/lifeConfig que ya tenía la sala.
 */
export function resetGame(state: GameState): GameState {
  const revivedPlayers = state.players.map((p) => ({ ...p, eliminated: false, ...(p.team !== undefined ? { turns: 0 } : {}) }));
  return createInitialState(revivedPlayers, state.timerConfig, state.lifeConfig, state.boardConfig);
}

/**
 * Aplica el efecto de que se acabó el tiempo de un turno, según timerConfig.onTimeout:
 * - "skip_turn": simplemente pasa al siguiente jugador elegible, sin colocar marca.
 * - "random_move": elige una casilla vacía al azar y juega ahí como si el jugador la hubiera elegido.
 * En modo "life", además aplica `damageOnTimeout` de daño al jugador cuyo turno expiró
 * (vía applyDamage, que ya maneja eliminación y victoria por eliminación).
 *
 * No hace nada (devuelve el mismo estado) si timerConfig.mode === "none" o si la
 * partida ya no está en curso - el servidor es responsable de no llamar a esto
 * fuera de esos casos, pero se protege igual por robustez.
 */
export function applyTurnTimeout(state: GameState, disconnectedIds: Set<number> = new Set()): GameState {
  if (state.timerConfig.mode === "none") return state;
  if (state.status.kind !== "playing") return state;

  const timedOutPlayer = state.players[state.currentPlayerIndex];
  let nextState = state;

  // Aplicar daño si el modo es "life", ANTES de mover el turno (para que si esto
  // dispara victoria por eliminación, la partida ya quede en ese estado y no
  // sigamos avanzando el turno de una partida que técnicamente ya terminó).
  if (state.timerConfig.mode === "life") {
    nextState = applyDamage(state, timedOutPlayer.id, state.timerConfig.damageOnTimeout);
    if (nextState.status.kind !== "playing") {
      return nextState; // victoria por eliminación ya resuelta dentro de applyDamage
    }
  }

  // Efecto sobre el tablero/turno: según la variante elegida por el creador.
  if (state.timerConfig.onTimeout === "random_move") {
    const emptyIndices = nextState.board
      .map((cell, i) => (cell === null ? i : -1))
      .filter((i) => i !== -1);
    if (emptyIndices.length > 0) {
      const randomIndex = emptyIndices[Math.floor(Math.random() * emptyIndices.length)];
      // playMove ya se encarga de avanzar currentPlayerIndex correctamente.
      return playMove(nextState, randomIndex, disconnectedIds);
    }
    // Sin casillas vacías (tablero lleno): cae al caso skip_turn de abajo.
  }

  // skip_turn (o random_move sin casillas disponibles): avanza el turno sin tocar el tablero.
  const players = bumpTurns(nextState.players, timedOutPlayer.id);
  const next = nextEligiblePlayerIndex(players, nextState.currentPlayerIndex, disconnectedIds);
  return {
    ...nextState,
    players,
    currentPlayerIndex: next !== null ? next : nextState.currentPlayerIndex,
    turnStartedAt: Date.now(),
  };
}
