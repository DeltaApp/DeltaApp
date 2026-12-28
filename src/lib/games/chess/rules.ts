// The rules of chess, without a screen: a position, its moves, making them and taking them back, FEN.
//
// The board is 16 squares wide with walls around the 8 x 8 in use, so every walk along a line ends by itself:
// a1 is 32, h1 is 39, a2 is 48, h8 is 151. A piece is its type plus 8 (white) or 16 (black).
// A move is one number: from | to << 8 | promotion << 16 | kind << 19.

export type Side = 0 | 1; // white, black

export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;
const WALL = 32;

const TWO_STEPS = 1;
const EN_PASSANT = 2;
const CASTLING = 3;

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type Ending = 'checkmate' | 'stalemate' | 'repetition' | 'fifty' | 'material';

export const fromOf = (move: number) => move & 255;
export const toOf = (move: number) => (move >> 8) & 255;
export const promotionOf = (move: number) => (move >> 16) & 7;
export const isCastling = (move: number) => move >> 19 === CASTLING;
export const isEnPassant = (move: number) => move >> 19 === EN_PASSANT;

export const typeOf = (piece: number) => piece & 7;
export const sideOf = (piece: number) => (piece >> 4) as Side;
export const pieceOf = (side: Side, type: number) => type | (8 << side);

/** File and rank count from 0. */
export const fileOf = (square: number) => square & 7;
export const rankOf = (square: number) => (square >> 4) - 2;
export const squareAt = (file: number, rank: number) => ((rank + 2) << 4) | file;
export const nameOf = (square: number) => 'abcdefgh'[fileOf(square)] + (rankOf(square) + 1);

/** The number of a square like `e4`, 0 when it isn't one. */
export function squareNamed(name: string): number {
  return /^[a-h][1-8]$/.test(name) ? squareAt(name.charCodeAt(0) - 97, Number(name[1]) - 1) : 0;
}

/** The lines first (rook, then bishop), so a slice of them fits rook, bishop and queen. */
export const LINES = new Int8Array([16, -16, 1, -1, 17, 15, -15, -17]);
export const JUMPS = new Int8Array([33, 31, 18, 14, -14, -18, -31, -33]);

const LETTERS = '.pnbrqk';

/** The castling rights that are left when something moves from or to a square: 1 and 2 white short and long, 4 and 8 black. */
const RIGHTS = new Uint8Array(192).fill(15);
RIGHTS[36] = 12;
RIGHTS[39] = 14;
RIGHTS[32] = 13;
RIGHTS[148] = 3;
RIGHTS[151] = 11;
RIGHTS[144] = 7;

/** Spreads a number over all 32 bits, always the same way. The products matter: shifts alone would leave the keys dependent. */
export function scramble(n: number): number {
  n = Math.imul(n ^ (n >>> 15), 0x51e6e8bd);
  n = Math.imul(n ^ (n >>> 13), 0xb68e72fd);
  return n ^ (n >>> 16);
}

// Two numbers for each piece on each square, each set of rights and each en passant file: put together with XOR they are
// the key of a position.
const KEYS_LO = Int32Array.from({ length: 32 << 8 }, (_, i) => scramble(i * 2 + 0x51ab3));
const KEYS_HI = Int32Array.from({ length: 32 << 8 }, (_, i) => scramble(i * 2 + 0x6d2b79f4));
// no piece has these numbers
const RIGHTS_KEY = 0;
const FILE_KEY = 1 << 8;
const TURN_KEY = 2 << 8;

const STRIDE = 5; // numbers kept for each move made: the move, the piece taken, the state, both halves of the key

export class Position {
  readonly board = new Uint8Array(192).fill(WALL);
  /** Where the pieces stand: white's from 0 on, black's from 16 on, `counts` of each. */
  readonly squares = new Uint8Array(32);
  readonly counts = new Uint8Array(2);
  readonly kings = new Uint8Array(2);
  private readonly places = new Uint8Array(192); // the index in `squares` of the piece on a square

  turn: Side = 0;
  rights = 0;
  /** The square behind a pawn that has just moved two, only when it can really be taken there. Otherwise 0. */
  passant = 0;
  /** Half moves since a pawn moved or something was taken. */
  half = 0;
  lo = 0;
  hi = 0;

  /** How many moves were made since the start. */
  made = 0;
  private past = new Int32Array(256 * STRIDE);
  private readonly offset: number; // half moves before the first one made here

  constructor(fen = START) {
    const [rows, turn, rights, passant, half = '0', full = '1'] = fen.trim().split(/\s+/);
    for (let rank = 0; rank < 8; rank++)
      for (let file = 0; file < 8; file++) this.board[squareAt(file, rank)] = 0;

    const ranks = rows.split('/');
    if (ranks.length !== 8) throw new Error('FEN: not 8 ranks');
    ranks.forEach((row, i) => {
      let file = 0;
      for (const letter of row) {
        const type = LETTERS.indexOf(letter.toLowerCase());
        if (/[1-8]/.test(letter)) file += Number(letter);
        else if (type < PAWN || file > 7) throw new Error('FEN: a rank is wrong');
        else if (type === PAWN && (i === 0 || i === 7))
          throw new Error('FEN: a pawn on the last rank');
        else
          this.put(squareAt(file++, 7 - i), pieceOf(letter === letter.toLowerCase() ? 1 : 0, type));
      }
      if (file !== 8) throw new Error('FEN: a rank is not 8 long');
    });
    for (const side of [0, 1] as const) {
      const kings = this.squares
        .subarray(side * 16, side * 16 + this.counts[side])
        .filter((s) => typeOf(this.board[s]) === KING);
      if (kings.length !== 1) throw new Error('FEN: not one king each');
      this.kings[side] = kings[0];
    }

    if (turn === 'b') {
      this.turn = 1;
      this.lo ^= KEYS_LO[TURN_KEY];
      this.hi ^= KEYS_HI[TURN_KEY];
    }
    for (const [letter, right, king, rook] of [
      ['K', 1, 36, 39],
      ['Q', 2, 36, 32],
      ['k', 4, 148, 151],
      ['q', 8, 148, 144],
    ] as const) {
      const side = right > 2 ? 1 : 0;
      if (!rights?.includes(letter)) continue;
      if (this.board[king] === pieceOf(side, KING) && this.board[rook] === pieceOf(side, ROOK))
        this.rights |= right;
    }
    this.lo ^= KEYS_LO[RIGHTS_KEY | this.rights];
    this.hi ^= KEYS_HI[RIGHTS_KEY | this.rights];
    const target = squareNamed(passant ?? '');
    const pawn = target + (this.turn ? 16 : -16);
    if (
      target &&
      rankOf(target) === (this.turn ? 2 : 5) &&
      !this.board[target] &&
      this.board[pawn] === pieceOf(this.other, PAWN)
    )
      this.setPassant(target);
    this.half = Math.max(0, Math.trunc(Number(half)) || 0);
    this.offset = (Math.max(1, Math.trunc(Number(full)) || 1) - 1) * 2 + this.turn;
    if (this.attacked(this.kings[this.other], this.turn))
      throw new Error('FEN: the king of the side that just moved is in check');
  }

  get other(): Side {
    return (this.turn ^ 1) as Side;
  }

  /** The number of the move, as in a list of moves: 1 until black has moved once. */
  get full(): number {
    return ((this.offset + this.made) >> 1) + 1;
  }

  private put(square: number, piece: number) {
    const side = piece >> 4;
    const place = side * 16 + this.counts[side]++;
    this.board[square] = piece;
    this.squares[place] = square;
    this.places[square] = place;
    this.lo ^= KEYS_LO[(piece << 8) | square];
    this.hi ^= KEYS_HI[(piece << 8) | square];
  }

  private shift(from: number, to: number) {
    const piece = this.board[from];
    const place = this.places[from];
    this.board[from] = 0;
    this.board[to] = piece;
    this.squares[place] = to;
    this.places[to] = place;
    this.lo ^= KEYS_LO[(piece << 8) | from] ^ KEYS_LO[(piece << 8) | to];
    this.hi ^= KEYS_HI[(piece << 8) | from] ^ KEYS_HI[(piece << 8) | to];
  }

  /** Whether a piece of `by` could take on this square. */
  attacked(square: number, by: number): boolean {
    const { board } = this;
    const own = 8 << by;
    const back = by ? 16 : -16;
    if (board[square + back - 1] === (own | PAWN) || board[square + back + 1] === (own | PAWN))
      return true;
    for (let i = 0; i < 8; i++) if (board[square + JUMPS[i]] === (own | KNIGHT)) return true;
    for (let i = 0; i < 8; i++) {
      const step = LINES[i];
      let to = square + step;
      if (board[to] === (own | KING)) return true;
      while (board[to] === 0) to += step;
      const piece = board[to];
      if (piece === (own | QUEEN) || piece === (own | (i < 4 ? ROOK : BISHOP))) return true;
    }
    return false;
  }

  check(): boolean {
    return this.attacked(this.kings[this.turn], this.turn ^ 1);
  }

  /**
   * Writes the moves of the side to move into `out` from `at` on and returns where they end. Some may leave the own king in
   * check: `make` refuses those. `loud`: only captures and new queens.
   */
  generate(out: Int32Array, at: number, loud = false): number {
    const { board, squares, turn } = this;
    const enemy = 16 >> turn;
    const forward = turn ? -16 : 16;
    const first = turn ? 8 : 3; // the rows (square >> 4) a pawn of this side starts on and promotes from
    const last = turn ? 3 : 8;

    for (let i = turn * 16, end = i + this.counts[turn]; i < end; i++) {
      const from = squares[i];
      const type = board[from] & 7;

      if (type === PAWN) {
        const row = from >> 4;
        const one = from + forward;
        if (board[one] === 0 && (row === last || !loud)) {
          if (row === last) at = this.promote(out, at, from | (one << 8), loud);
          else {
            out[at++] = from | (one << 8);
            if (row === first && board[one + forward] === 0)
              out[at++] = from | ((one + forward) << 8) | (TWO_STEPS << 19);
          }
        }
        for (let to = one - 1; to <= one + 1; to += 2) {
          if (board[to] & enemy) {
            if (row === last) at = this.promote(out, at, from | (to << 8), loud);
            else out[at++] = from | (to << 8);
          } else if (to === this.passant) out[at++] = from | (to << 8) | (EN_PASSANT << 19);
        }
        continue;
      }

      if (type === KNIGHT || type === KING) {
        const steps = type === KING ? LINES : JUMPS;
        for (let j = 0; j < 8; j++) {
          const to = from + steps[j];
          if (board[to] & enemy || (board[to] === 0 && !loud)) out[at++] = from | (to << 8);
        }
        continue;
      }

      for (let j = type === BISHOP ? 4 : 0, stop = type === ROOK ? 4 : 8; j < stop; j++) {
        const step = LINES[j];
        let to = from + step;
        for (; board[to] === 0; to += step) if (!loud) out[at++] = from | (to << 8);
        if (board[to] & enemy) out[at++] = from | (to << 8);
      }
    }

    const rights = loud ? 0 : (this.rights >> (turn * 2)) & 3;
    if (rights) {
      const king = this.kings[turn];
      const them = turn ^ 1;
      if (this.attacked(king, them)) return at;
      // where the king lands is checked by make(), like for every other move
      if (rights & 1 && !board[king + 1] && !board[king + 2] && !this.attacked(king + 1, them)) {
        out[at++] = king | ((king + 2) << 8) | (CASTLING << 19);
      }
      if (
        rights & 2 &&
        !board[king - 1] &&
        !board[king - 2] &&
        !board[king - 3] &&
        !this.attacked(king - 1, them)
      ) {
        out[at++] = king | ((king - 2) << 8) | (CASTLING << 19);
      }
    }
    return at;
  }

  private promote(out: Int32Array, at: number, move: number, loud: boolean): number {
    out[at++] = move | (QUEEN << 16);
    if (loud) return at;
    out[at++] = move | (KNIGHT << 16);
    out[at++] = move | (ROOK << 16);
    out[at++] = move | (BISHOP << 16);
    return at;
  }

  private remember(move: number, taken: number) {
    if ((this.made + 1) * STRIDE > this.past.length) {
      const longer = new Int32Array(this.past.length * 2);
      longer.set(this.past);
      this.past = longer;
    }
    const { past } = this;
    const at = this.made++ * STRIDE;
    past[at] = move;
    past[at + 1] = taken;
    past[at + 2] = this.rights | (this.passant << 4) | (this.half << 12);
    past[at + 3] = this.lo;
    past[at + 4] = this.hi;
  }

  /** Plays a move from `generate`. If it would leave the own king in check nothing changes and the answer is false. */
  make(move: number): boolean {
    const { board, places, turn } = this;
    const from = move & 255;
    const to = (move >> 8) & 255;
    const kind = move >> 19;
    const them = turn ^ 1;
    const pawn = (board[from] & 7) === PAWN;
    const takenOn = kind === EN_PASSANT ? to + (turn ? 16 : -16) : to;
    const taken = board[takenOn];
    this.remember(move, taken | (places[takenOn] << 8));

    if (taken) {
      const place = places[takenOn];
      const end = them * 16 + --this.counts[them];
      const moved = this.squares[end];
      this.squares[place] = moved;
      places[moved] = place;
      board[takenOn] = 0;
      this.lo ^= KEYS_LO[(taken << 8) | takenOn];
      this.hi ^= KEYS_HI[(taken << 8) | takenOn];
    }
    this.shift(from, to);
    const promotion = (move >> 16) & 7;
    if (promotion) {
      const before = board[to];
      const after = promotion | (8 << turn);
      board[to] = after;
      this.lo ^= KEYS_LO[(before << 8) | to] ^ KEYS_LO[(after << 8) | to];
      this.hi ^= KEYS_HI[(before << 8) | to] ^ KEYS_HI[(after << 8) | to];
    }
    if (kind === CASTLING) {
      if (to > from) this.shift(from + 3, from + 1);
      else this.shift(from - 4, from - 1);
    }
    if (from === this.kings[turn]) this.kings[turn] = to;

    if (this.attacked(this.kings[turn], them)) {
      this.turn = them as Side;
      this.unmake();
      return false;
    }

    const rights = this.rights & RIGHTS[from] & RIGHTS[to];
    if (rights !== this.rights) {
      this.lo ^= KEYS_LO[RIGHTS_KEY | this.rights] ^ KEYS_LO[RIGHTS_KEY | rights];
      this.hi ^= KEYS_HI[RIGHTS_KEY | this.rights] ^ KEYS_HI[RIGHTS_KEY | rights];
      this.rights = rights;
    }
    if (this.passant) {
      this.lo ^= KEYS_LO[FILE_KEY | (this.passant & 7)];
      this.hi ^= KEYS_HI[FILE_KEY | (this.passant & 7)];
      this.passant = 0;
    }
    this.half = pawn || taken ? 0 : this.half + 1;
    this.turn = them as Side;
    this.lo ^= KEYS_LO[TURN_KEY];
    this.hi ^= KEYS_HI[TURN_KEY];
    if (kind === TWO_STEPS) this.setPassant((from + to) >> 1);
    return true;
  }

  /** Two positions are only the same for a repetition when the same captures are possible, so a pinned pawn doesn't count. */
  private setPassant(target: number) {
    const { board, turn } = this;
    const back = turn ? 16 : -16;
    const pawn = (8 << turn) | PAWN;
    for (let from = target + back - 1; from <= target + back + 1; from += 2) {
      if (board[from] !== pawn) continue;
      const taken = board[target + back];
      board[from] = board[target + back] = 0;
      board[target] = pawn;
      const safe = !this.attacked(this.kings[turn], turn ^ 1);
      board[from] = pawn;
      board[target + back] = taken;
      board[target] = 0;
      if (!safe) continue;
      this.passant = target;
      this.lo ^= KEYS_LO[FILE_KEY | (target & 7)];
      this.hi ^= KEYS_HI[FILE_KEY | (target & 7)];
      return;
    }
  }

  unmake() {
    const { board, places, squares, past } = this;
    const at = --this.made * STRIDE;
    const move = past[at];
    const them = this.turn;
    const turn = (them ^ 1) as Side;
    this.turn = turn;
    if (move) {
      const from = move & 255;
      const to = (move >> 8) & 255;
      const kind = move >> 19;
      const place = places[to];
      board[from] = (move >> 16) & 7 ? (8 << turn) | PAWN : board[to];
      board[to] = 0;
      squares[place] = from;
      places[from] = place;
      if (kind === CASTLING) {
        if (to > from) this.shift(from + 1, from + 3);
        else this.shift(from - 1, from - 4);
      }
      const taken = past[at + 1] & 255;
      if (taken) {
        const takenOn = kind === EN_PASSANT ? to + (turn ? 16 : -16) : to;
        const old = past[at + 1] >> 8;
        const end = them * 16 + this.counts[them]++;
        squares[end] = squares[old];
        places[squares[end]] = end;
        squares[old] = takenOn;
        places[takenOn] = old;
        board[takenOn] = taken;
      }
      if (this.kings[turn] === to) this.kings[turn] = from;
    }
    const state = past[at + 2];
    this.rights = state & 15;
    this.passant = (state >> 4) & 255;
    this.half = state >> 12;
    this.lo = past[at + 3];
    this.hi = past[at + 4];
  }

  /** Lets the other side move twice in a row. Not a move of chess: the bot uses it to see what is threatened. */
  pass() {
    this.remember(0, 0);
    if (this.passant) {
      this.lo ^= KEYS_LO[FILE_KEY | (this.passant & 7)];
      this.hi ^= KEYS_HI[FILE_KEY | (this.passant & 7)];
      this.passant = 0;
    }
    this.half = 0;
    this.turn = this.other;
    this.lo ^= KEYS_LO[TURN_KEY];
    this.hi ^= KEYS_HI[TURN_KEY];
  }

  legal(): number[] {
    const moves = new Int32Array(256);
    const end = this.generate(moves, 0);
    return Array.from(moves.subarray(0, end)).filter((move) => {
      const fine = this.make(move);
      if (fine) this.unmake();
      return fine;
    });
  }

  /** How often this position has been on the board, now included. */
  times(): number {
    const { past, lo, hi } = this;
    let times = 1;
    for (let i = this.made - 4, end = Math.max(0, this.made - this.half); i >= end; i -= 2) {
      if (past[i * STRIDE + 3] === lo && past[i * STRIDE + 4] === hi) times++;
    }
    return times;
  }

  /** For the bot, which goes on from the position after `start` moves: this one came up since then, or twice before. */
  seenBefore(start: number): boolean {
    const { past, lo, hi } = this;
    let times = 0;
    for (let i = this.made - 4, end = Math.max(0, this.made - this.half); i >= end; i -= 2) {
      if (
        past[i * STRIDE + 3] === lo &&
        past[i * STRIDE + 4] === hi &&
        (i >= start || ++times === 2)
      )
        return true;
    }
    return false;
  }

  /** The square the last move went to, 0 before the first one. */
  lastTo(): number {
    return this.made ? toOf(this.past[(this.made - 1) * STRIDE]) : 0;
  }

  /** Nobody can mate any more: bare kings, a single knight or bishop, or only bishops that all stand on the same colour. */
  dead(): boolean {
    let knights = 0;
    const bishops = [0, 0]; // by the colour of their squares
    for (const side of [0, 1]) {
      for (let i = side * 16, end = i + this.counts[side]; i < end; i++) {
        const square = this.squares[i];
        const type = typeOf(this.board[square]);
        if (type === KNIGHT) knights++;
        else if (type === BISHOP) bishops[(fileOf(square) + rankOf(square)) & 1]++;
        else if (type !== KING) return false;
      }
    }
    return knights + bishops[0] + bishops[1] < 2 || (!knights && (!bishops[0] || !bishops[1]));
  }

  /** How the game is over in this position, if it is. Threefold repetition and fifty moves end it without anyone asking. */
  ending(): Ending | undefined {
    if (!this.legal().length) return this.check() ? 'checkmate' : 'stalemate';
    if (this.dead()) return 'material';
    if (this.half >= 100) return 'fifty';
    if (this.times() >= 3) return 'repetition';
  }

  fen(): string {
    const rows = [];
    for (let rank = 7; rank >= 0; rank--) {
      let row = '';
      for (let file = 0; file < 8; file++) {
        const piece = this.board[squareAt(file, rank)];
        const letter = LETTERS[typeOf(piece)];
        row += !piece ? '1' : sideOf(piece) ? letter : letter.toUpperCase();
      }
      rows.push(row.replace(/1+/g, (empty) => String(empty.length)));
    }
    const rights = [...'KQkq'].filter((_, i) => this.rights & (1 << i)).join('') || '-';
    const passant = this.passant ? nameOf(this.passant) : '-';
    return `${rows.join('/')} ${this.turn ? 'b' : 'w'} ${rights} ${passant} ${this.half} ${this.full}`;
  }
}
