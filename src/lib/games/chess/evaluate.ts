// What a position is worth to the side to move, in hundredths of a pawn, without looking ahead.
import { BISHOP, JUMPS, KING, KNIGHT, LINES, PAWN, Position, QUEEN, ROOK, squareAt } from './rules';

/**
 * All values come in twos: for the middlegame and for the endgame. In between, the pieces that are left decide how much each
 * of the two counts.
 */
export const WEIGHTS = {
  material: pairs([82, 104], [325, 300], [340, 315], [470, 540], [980, 980], [0, 0]),
  /** pawn to king x 8 ranks seen from the own side x files a to d; e to h are the same mirrored */
  squares: startingSquares(),
  /** by the number of squares a piece can go to */
  knightMoves: ramp(9, 12, 10),
  bishopMoves: ramp(14, 11, 12),
  rookMoves: ramp(15, 5, 12),
  queenMoves: ramp(28, 3, 7),
  /** by rank */
  passed: pairs([0, 0], [0, 8], [2, 14], [8, 30], [28, 55], [60, 95], [100, 150], [0, 0]),
  /** no piece in front of a passed pawn, for each rank beyond the third */
  free: pairs([4, 14]),
  /** for each step the other king is farther away from a passed pawn than the own one, and each rank beyond the third */
  escort: pairs([0, 4]),
  supported: pairs([9, 6]),
  beside: pairs([6, 4]),
  isolated: pairs([-12, -10]),
  doubled: pairs([-10, -20]),
  backward: pairs([-10, -9]),
  bishopPair: pairs([28, 48]),
  openFile: pairs([30, 10]),
  halfOpenFile: pairs([13, 8]),
  /** a pawn in front of the king has moved one square up, or is gone or farther up */
  shieldUp: pairs([-10, 0]),
  shieldGone: pairs([-26, 0]),
  /** a pawn attacks a piece, a knight or bishop a rook or queen, a rook a queen */
  pawnHits: pairs([48, 38]),
  minorHits: pairs([32, 28]),
  rookHits: pairs([38, 18]),
  /** a sixteenth of it for the square of the force around the other king */
  danger: pairs([18, 0]),
  tempo: pairs([14, 8]),
};

function pairs(...values: number[][]) {
  return Int16Array.from(values.flat());
}

/** The first free squares matter most. */
function ramp(length: number, middle: number, end: number) {
  const mean = Math.sqrt(length / 2.2);
  return pairs(
    ...Array.from({ length }, (_, i) => [
      (Math.sqrt(i) - mean) * middle,
      (Math.sqrt(i) - mean) * end,
    ]),
  );
}

function startingSquares() {
  const values = [];
  for (let type = PAWN; type <= KING; type++) {
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 4; file++) {
        const centre = file + Math.min(rank, 7 - rank);
        const strong = file > 1 && (rank === 3 || rank === 4) ? 18 : 0;
        if (type === PAWN)
          values.push([rank * 3 - 8 + strong - (rank === 1 && file === 3 ? 12 : 0), rank * 6 - 14]);
        if (type === KNIGHT)
          values.push([centre * 9 - 32 + (rank > 3 && rank < 6 ? 8 : 0), centre * 6 - 20]);
        if (type === BISHOP) values.push([centre * 4 - 10 - (rank ? 0 : 8), centre * 3 - 9]);
        if (type === ROOK) values.push([file * 3 - 5 + (rank === 6 ? 14 : 0), rank === 6 ? 10 : 0]);
        if (type === QUEEN) values.push([centre * 2 - 6, centre * 5 - 16]);
        if (type === KING)
          values.push([rank ? -20 - rank * 12 : [20, 28, 6, -8][file], centre * 11 - 34]);
      }
    }
  }
  return pairs(...values);
}

// material and squares in one, by piece << 8 | square, black's with a minus
const MIDDLE = new Int16Array(32 << 8);
const END = new Int16Array(32 << 8);
// by type << 5 | free squares
const MOVES_MIDDLE = new Int16Array(6 << 5);
const MOVES_END = new Int16Array(6 << 5);

/** Has to be called when WEIGHTS have changed. */
export function prepare() {
  const { knightMoves, bishopMoves, rookMoves, queenMoves } = WEIGHTS;
  [knightMoves, bishopMoves, rookMoves, queenMoves].forEach((values, i) => {
    for (let moves = 0; moves < values.length / 2; moves++) {
      MOVES_MIDDLE[((KNIGHT + i) << 5) | moves] = values[moves * 2];
      MOVES_END[((KNIGHT + i) << 5) | moves] = values[moves * 2 + 1];
    }
  });
  for (let type = PAWN; type <= KING; type++) {
    for (let rank = 0; rank < 8; rank++) {
      for (let file = 0; file < 8; file++) {
        const at = ((type - 1) * 32 + rank * 4 + Math.min(file, 7 - file)) * 2;
        [MIDDLE, END].forEach((table, i) => {
          const value = WEIGHTS.material[(type - 1) * 2 + i] + WEIGHTS.squares[at + i];
          table[((8 | type) << 8) | squareAt(file, rank)] = value;
          table[((16 | type) << 8) | squareAt(file, 7 - rank)] = -value;
        });
      }
    }
  }
}
prepare();

const { passed, free, escort, supported, beside, isolated, doubled, backward } = WEIGHTS;
const { bishopPair, openFile, halfOpenFile, shieldUp, shieldGone } = WEIGHTS;
const { pawnHits, minorHits, rookHits, danger, tempo } = WEIGHTS;

/** How much of the middlegame each piece stands for: 24 with all of them on the board. */
const PHASE = new Uint8Array([0, 0, 1, 1, 2, 4, 0, 0]);
/** How much an attack on a square around the king counts. */
const FORCE = new Uint8Array([0, 0, 2, 2, 3, 5, 0, 0]);

/** 1 for a king's own square and those around it, by the difference of both + 128. */
const AROUND = new Uint8Array(256);
for (const rank of [-16, 0, 16]) for (const file of [-1, 0, 1]) AROUND[128 + rank + file] = 1;

/** The steps a king needs from one square to the other. */
export const distance = (a: number, b: number) =>
  Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 4) - (b >> 4)));

// by side * 10 + file + 1: the number of pawns, and how far the hindmost has come (8: there is none)
const pawns = new Int8Array(20);
const hindmost = new Int8Array(20);

/** What the finer points add up to at most, nearly always. */
const DOUBT = 350;

/** Outside of `alpha` to `beta` a rough answer does, as nobody asks how far outside it is. */
export function evaluate(position: Position, alpha = -Infinity, beta = Infinity): number {
  const { board, squares, counts, kings, turn } = position;
  let middle = 0; // white's minus black's
  let end = 0;
  let white = 0; // what is left of the middlegame, from each side's pieces
  let black = 0;

  pawns.fill(0);
  hindmost.fill(8);
  for (let side = 0; side < 2; side++) {
    for (let i = side * 16, last = i + counts[side]; i < last; i++) {
      const square = squares[i];
      const piece = board[square];
      middle += MIDDLE[(piece << 8) | square];
      end += END[(piece << 8) | square];
      if ((piece & 7) !== PAWN) {
        if (side) black += PHASE[piece & 7];
        else white += PHASE[piece & 7];
        continue;
      }
      const file = side * 10 + (square & 7) + 1;
      const rank = side ? 9 - (square >> 4) : (square >> 4) - 2;
      pawns[file]++;
      if (rank < hindmost[file]) hindmost[file] = rank;
    }
  }
  const phase = Math.min(white + black, 24);
  if (phase > 6) {
    const rough = Math.trunc((middle * phase + end * (24 - phase)) / 24) * (turn ? -1 : 1);
    if (rough + DOUBT <= alpha || rough - DOUBT >= beta) return rough;
  }

  for (let side = 0; side < 2; side++) {
    const enemy = 16 >> side;
    const enemyPawn = enemy | PAWN;
    const forward = side ? -16 : 16;
    const mine = side * 10 + 1;
    const theirs = 11 - side * 10;
    const king = kings[side];
    const target = kings[side ^ 1];
    let mg = 0; // for this side
    let eg = 0;
    let bishops = 0;
    let attackers = 0;
    let force = 0;

    for (let i = side * 16, last = i + counts[side]; i < last; i++) {
      const square = squares[i];
      const piece = board[square];
      const type = piece & 7;
      const file = square & 7;

      if (type === PAWN) {
        const rank = side ? 9 - (square >> 4) : (square >> 4) - 2;
        const next = square + forward;
        const guarded =
          board[square - forward - 1] === piece || board[square - forward + 1] === piece;
        if (guarded) {
          mg += supported[0];
          eg += supported[1];
        }
        if (board[square + 1] === piece || board[square - 1] === piece) {
          mg += beside[0];
          eg += beside[1];
        }
        if (!pawns[mine + file - 1] && !pawns[mine + file + 1]) {
          mg += isolated[0];
          eg += isolated[1];
        } else if (
          hindmost[mine + file - 1] > rank &&
          hindmost[mine + file + 1] > rank &&
          (board[next + forward - 1] === enemyPawn || board[next + forward + 1] === enemyPawn)
        ) {
          mg += backward[0];
          eg += backward[1];
        }
        if (hindmost[mine + file] < rank) {
          mg += doubled[0];
          eg += doubled[1];
        }
        for (let to = next - 1; to <= next + 1; to += 2) {
          if (board[to] & enemy && board[to] !== enemyPawn) {
            mg += pawnHits[0];
            eg += pawnHits[1];
          }
        }

        const ahead = 7 - rank;
        if (
          hindmost[theirs + file - 1] < ahead ||
          hindmost[theirs + file] < ahead ||
          hindmost[theirs + file + 1] < ahead
        )
          continue;
        mg += passed[rank * 2];
        eg += passed[rank * 2 + 1];
        if (rank < 3) continue;
        eg += escort[1] * (rank - 2) * (distance(next, target) - distance(next, king));
        if (board[next] === 0) {
          mg += free[0] * (rank - 2);
          eg += free[1] * (rank - 2);
        }
        continue;
      }

      if (type === KING) {
        const rank = side ? 9 - (square >> 4) : (square >> 4) - 2;
        for (let near = Math.max(0, file - 1), stop = Math.min(7, file + 1); near <= stop; near++) {
          const away = hindmost[mine + near] - rank;
          if (away === 2) mg += shieldUp[0];
          else if (away !== 1) mg += shieldGone[0];
        }
        continue;
      }

      let moves = 0;
      let near = 0;
      if (type === KNIGHT) {
        for (let j = 0; j < 8; j++) {
          const to = square + JUMPS[j];
          if (board[to] === 32) continue;
          near += AROUND[128 + to - target];
          const hit = board[to] & enemy ? board[to] & 7 : 0;
          if (hit === ROOK || hit === QUEEN) {
            mg += minorHits[0];
            eg += minorHits[1];
          }
          // a square that a pawn covers is no use to a knight
          if (
            hit ||
            (board[to] === 0 &&
              board[to + forward - 1] !== enemyPawn &&
              board[to + forward + 1] !== enemyPawn)
          )
            moves++;
        }
      } else {
        for (let j = type === BISHOP ? 4 : 0, stop = type === ROOK ? 4 : 8; j < stop; j++) {
          const step = LINES[j];
          let to = square + step;
          for (; board[to] === 0; to += step) {
            moves++;
            near += AROUND[128 + to - target];
          }
          if (board[to] === 32) continue;
          near += AROUND[128 + to - target];
          if (!(board[to] & enemy)) continue;
          moves++;
          const hit = board[to] & 7;
          if (type === BISHOP && (hit === ROOK || hit === QUEEN)) {
            mg += minorHits[0];
            eg += minorHits[1];
          } else if (type === ROOK && hit === QUEEN) {
            mg += rookHits[0];
            eg += rookHits[1];
          }
        }
      }
      mg += MOVES_MIDDLE[(type << 5) | moves];
      eg += MOVES_END[(type << 5) | moves];
      if (near) {
        attackers++;
        force += near * FORCE[type];
      }

      if (type === BISHOP && ++bishops === 2) {
        mg += bishopPair[0];
        eg += bishopPair[1];
      }
      if (type === ROOK && !pawns[mine + file]) {
        const open = pawns[theirs + file] ? halfOpenFile : openFile;
        mg += open[0];
        eg += open[1];
      }
    }

    // one piece alone doesn't mate
    if (attackers > 1) mg += Math.min(500, (force * force * danger[0]) >> 4);
    if (side === turn) {
      mg += tempo[0];
      eg += tempo[1];
    }
    middle += side ? -mg : mg;
    end += side ? -eg : eg;
  }

  let score = (middle * phase + end * (24 - phase)) / 24;
  const strong = score > 0 ? 0 : 1;
  if (phase < 13 && !anyPawns(strong))
    score = withoutPawns(position, score, strong, strong ? black - white : white - black);
  // a lead shrinks while nothing is taken or moved forward, so the bot does something before fifty moves are over
  score = (score * (200 - Math.min(position.half, 100))) / 200;
  return (turn ? -score : score) | 0;
}

function anyPawns(side: number): boolean {
  for (let file = side * 10 + 1; file < side * 10 + 9; file++) if (pawns[file]) return true;
  return false;
}

/** Endings where the sum lies: the stronger side has no pawn left that could become a queen. */
function withoutPawns(position: Position, score: number, strong: number, lead: number): number {
  const { board, squares, counts, kings } = position;
  let knight = 0;
  let bishop = 0;
  let others = 0;
  for (let i = strong * 16, last = i + counts[strong]; i < last; i++) {
    const type = board[squares[i]] & 7;
    if (type === KNIGHT && !knight) knight = squares[i];
    else if (type === BISHOP && !bishop) bishop = squares[i];
    else if (type !== KING) others++;
  }

  // a single knight or bishop more wins nothing, and neither do two knights
  if (lead < 2 || (counts[strong] === 3 && knight && !bishop && lead === 2)) return score / 8;
  if (counts[strong ^ 1] > 1) return score;

  // a bare king is mated at the edge, by bishop and knight only in a corner of the bishop's colour
  const loser = kings[strong ^ 1];
  const file = loser & 7;
  const rank = (loser >> 4) - 2;
  let edge = Math.max(3 - file, file - 4) + Math.max(3 - rank, rank - 4);
  if (knight && bishop && !others) {
    const light = (bishop + (bishop >> 4)) & 1;
    edge =
      7 -
      (light
        ? Math.min(file + 7 - rank, 7 - file + rank)
        : Math.min(file + rank, 14 - file - rank));
  }
  const drive = edge * 14 + (7 - distance(loser, kings[strong])) * 10;
  return score + (strong ? -drive : drive);
}
