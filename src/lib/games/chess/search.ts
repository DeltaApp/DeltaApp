// How the bot finds its move: it looks at more and more half moves ahead (iterative deepening, alpha-beta) until its limit.
import { evaluate } from './evaluate';
import { BISHOP, JUMPS, KING, KNIGHT, LINES, PAWN, Position, QUEEN, ROOK, scramble } from './rules';

export interface Level {
  name: string;
  about: string;
  /** half moves it looks ahead at most, longer for captures and checks */
  depth: number;
  /** the longest it may think, in milliseconds */
  limit: number;
  /** how many of the possible moves, of both sides, it doesn't see: 0 to 1 */
  overlook?: number;
  /** how much worse than the best a move may look and still be played now and then, in hundredths of a pawn */
  spread?: number;
}

export interface Answer {
  move: number;
  /** for the side to move, in hundredths of a pawn; close to MATE: a mate */
  score: number;
  depth: number;
  nodes: number;
}

export const MATE = 30000;
const SURE = MATE - 1000; // beyond it a score is a mate in so many half moves
const INFINITE = 32000;
const DEEPEST = 100; // half moves from the root, captures included

// what a stored score says: exact, at least, at most
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

const VALUE = new Int32Array([0, 100, 320, 335, 500, 1000, 20000, 0]);

/** Half moves that are enough to judge a position with a single move: it is played anyway. */
const FORCED = 6;

/** How many half moves less a late move is looked at, by depth << 6 | place in the order. */
const LESS = new Uint8Array(64 * 64);
for (let depth = 2; depth < 64; depth++) {
  for (let place = 2; place < 64; place++)
    LESS[(depth << 6) | place] = 0.6 + (Math.log(depth) * Math.log(place)) / 2.3;
}

export class Search {
  nodes = 0;

  private readonly roots: { move: number; score: number; seen: number }[];
  private depth = 1;
  private index = 0; // the next of `roots` at this depth
  private best = -INFINITE; // of this depth
  private low = -INFINITE; // the window for this depth
  private high = INFINITE;
  private widen = 0;
  private spent = 0;
  private finished = false;
  private found: Answer = { move: 0, score: 0, depth: 0, nodes: 0 };

  private stopped = false;
  private until = 0;

  private readonly moves = new Int32Array(256 * (DEEPEST + 1));
  private readonly order = new Int32Array(256 * (DEEPEST + 1));
  private readonly values = new Int32Array(DEEPEST + 1); // the evaluation at each half move of the line
  private readonly line = new Int32Array(DEEPEST + 1); // piece << 8 | square it went to
  private readonly killers = new Int32Array(2 * (DEEPEST + 1));
  private readonly replies = new Int32Array(32 << 8);
  private readonly history = new Int32Array(32 << 8);
  private readonly table: Int32Array; // four numbers each: both halves of the key, the move, score << 16 | depth << 8 | kind
  private readonly mask: number;
  private readonly start: number;
  private readonly overlook: number;
  private readonly spread: number;
  private readonly salt: number;
  private readonly last: number; // where the other side moved to

  /** `random`: 0 to 1, so a test can repeat a game. `now`: milliseconds. */
  constructor(
    private readonly position: Position,
    private readonly level: Level,
    private readonly random: () => number = Math.random,
    private readonly now: () => number = () => performance.now(),
  ) {
    const bits = level.depth > 8 ? 19 : level.depth > 4 ? 17 : 14;
    this.table = new Int32Array(4 << bits);
    this.mask = (1 << bits) - 1;
    this.start = position.made;
    this.salt = Math.trunc(random() * 0x7fffffff);
    this.last = position.lastTo();

    const legal = position.legal();
    // with fewer than 12 pieces there is less to miss, and nothing with 3: nobody leaves a queen beside a lone king
    const pieces = position.counts[0] + position.counts[1];
    this.overlook = (level.overlook ?? 0) * Math.min(1, (pieces - 3) / 9);
    this.spread = (level.spread ?? 0) * Math.min(1, pieces / 12);
    let seen = legal.filter((move) => !this.overlooks(move));
    if (!seen.length) seen = legal;
    this.roots = seen.map((move) => ({ move, score: 0, seen: 0 }));
    this.found.move = seen[0] ?? 0;
    if (!legal.length) this.finished = true;
  }

  /** Goes on thinking for this many milliseconds at most. True when the answer is there. */
  step(milliseconds: number): boolean {
    const begin = this.now();
    this.until = begin + Math.min(milliseconds, this.level.limit - this.spent);
    this.stopped = false;
    while (!this.finished && !this.stopped) this.iterate();
    this.spent += this.now() - begin;
    if (this.spent >= this.level.limit) this.finished = true;
    return this.finished;
  }

  /** Looks at the next move of the root, and at the next depth after the last one. */
  private iterate() {
    const { roots, position, level } = this;
    const root = roots[this.index];
    const open = !!this.spread; // every move needs its own score to choose from
    const alpha = open ? -INFINITE : Math.max(this.low, this.best);
    const beta = open ? INFINITE : this.high;

    const piece = position.board[root.move & 255];
    this.line[0] = (piece << 8) | ((root.move >> 8) & 255);
    position.make(root.move);
    const check = position.check();
    let score: number;
    if (open || !this.index) score = -this.look(this.depth - 1, -beta, -alpha, 1, check, false);
    else {
      score = -this.look(this.depth - 1, -alpha - 1, -alpha, 1, check, false);
      if (score > alpha && !this.stopped)
        score = -this.look(this.depth - 1, -beta, -alpha, 1, check, false);
    }
    position.unmake();
    if (this.stopped) return;

    root.score = score;
    if (!open && !this.index && score <= this.low) return this.again(-1);
    if (score > this.best) {
      this.best = score;
      this.found = { move: root.move, score, depth: this.depth, nodes: this.nodes };
      if (!open) {
        // the best move so far is looked at first from now on
        roots.splice(this.index, 1);
        roots.unshift(root);
        if (score >= this.high) return this.again(1);
      }
    }
    if (++this.index < roots.length) return;

    // this depth is done
    for (const each of roots) each.seen = each.score;
    if (open) roots.sort((a, b) => b.score - a.score);
    const { best } = this;
    const enough = roots.length < 2 ? Math.min(FORCED, level.depth) : level.depth;
    if (this.depth >= enough || MATE - Math.abs(best) <= this.depth) this.finished = true;
    this.depth++;
    this.index = 0;
    this.best = -INFINITE;
    this.widen = 25;
    this.low = this.depth > 4 ? best - this.widen : -INFINITE;
    this.high = this.depth > 4 ? best + this.widen : INFINITE;
  }

  /** The score lies outside of the window that was guessed from the depth before. */
  private again(direction: number) {
    this.widen *= 4;
    if (direction < 0) this.low = this.widen > 500 ? -INFINITE : this.low - this.widen;
    else this.high = this.widen > 500 ? INFINITE : this.high + this.widen;
    this.index = 0;
    this.best = -INFINITE;
  }

  answer(): Answer {
    const { roots, found, nodes, spread } = this;
    if (!spread || this.depth < 2) return { ...found, nodes };

    // any move near the best one, by the scores of the last depth that was finished
    const best = Math.max(...roots.map((root) => root.seen));
    const chances = roots.map((root) => Math.exp((root.seen - best) / spread));
    let left = this.random() * chances.reduce((sum, chance) => sum + chance, 0);
    const { move, seen } = roots.find((_, i) => (left -= chances[i]) < 0) ?? roots[0];
    return { move, score: seen, depth: this.depth - 1, nodes };
  }

  /**
   * A weak level doesn't see every move, the same ones all the time it thinks about one turn. Far moves and jumps are missed
   * most, taking back where something was just taken hardly ever: like a person who is new to the game.
   */
  private overlooks(move: number): boolean {
    const from = move & 255;
    const to = (move >> 8) & 255;
    const far = Math.max(Math.abs((from & 7) - (to & 7)), Math.abs((from >> 4) - (to >> 4)));
    const hard = to === this.last ? 0.3 : far > 3 ? 1.5 : far > 1 ? 1 : 0.6;
    return (scramble(move ^ this.salt) >>> 0) / 0x100000000 < this.overlook * hard;
  }

  private tired(): boolean {
    if ((++this.nodes & 255) === 0 && this.now() >= this.until) this.stopped = true;
    return this.stopped;
  }

  /** A draw by the rules, or a position that came up before on this line: going round in circles wins nothing. */
  private drawn(): boolean {
    const { position } = this;
    if (position.half < 4) return position.dead();
    return position.half >= 100 || position.seenBefore(this.start) || position.dead();
  }

  private look(
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    check: boolean,
    passed: boolean,
  ): number {
    const { position } = this;
    if (check && ply < 40) depth++;
    if (depth <= 0) return this.settle(alpha, beta, ply, check);
    if (this.tired()) return 0;
    if (ply >= DEEPEST) return evaluate(position);
    if (this.drawn() && !(check && !position.legal().length)) return 0;

    // a mate that was found already is shorter than everything below
    alpha = Math.max(alpha, ply - MATE);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const open = beta - alpha > 1;
    const { table } = this;
    const { lo, hi } = position;
    const entry = (lo & this.mask) << 2;
    let hint = 0;
    if (table[entry] === lo && table[entry + 1] === hi) {
      hint = table[entry + 2];
      const known = table[entry + 3];
      if (!open && ((known >> 8) & 255) >= depth) {
        const score = fromTable(known >> 16, ply);
        const kind = known & 3;
        if (kind === EXACT || (kind === LOWER ? score >= beta : score <= alpha)) return score;
      }
    }

    const value = check ? -INFINITE : evaluate(position);
    this.values[ply] = value;
    const improving = !check && ply > 2 && value > this.values[ply - 2];

    if (!open && !check && Math.abs(beta) < SURE) {
      // so far ahead that the last few half moves won't lose it
      if (depth < 8 && value - 85 * (depth - (improving ? 1 : 0)) >= beta) return value;
      // so far behind that only a capture could help
      if (depth < 4 && value + 180 * depth <= alpha) {
        const score = this.settle(alpha, beta, ply, false);
        if (score <= alpha) return score;
      }
      // even with the other side moving twice it stays good; with hardly a piece left, having to move can be what loses
      if (depth > 2 && !passed && value >= beta && this.pieces() > 2) {
        const less = 3 + (depth >> 2) + Math.min(3, ((value - beta) / 200) | 0);
        this.line[ply] = 0;
        position.pass();
        const score = -this.look(depth - 1 - less, -beta, 1 - beta, ply + 1, false, true);
        position.unmake();
        if (this.stopped) return 0;
        if (score >= beta) return score > SURE ? beta : score;
      }
    }
    if (!hint && depth > 3) depth--;

    const { moves, order, killers, history, line } = this;
    const from = ply << 8;
    const end = position.generate(moves, from);
    this.sort(from, end, hint, ply);

    let best = -INFINITE;
    let bestMove = 0;
    let legal = 0;
    let missed = false;
    const first = alpha;
    for (let i = from; i < end; i++) {
      const move = this.next(i, end);
      if (this.overlook && this.overlooks(move)) {
        if (!legal && !missed && position.make(move)) {
          position.unmake();
          missed = true;
        }
        continue;
      }
      const to = (move >> 8) & 255;
      const piece = position.board[move & 255];
      const quiet = position.board[to] === 0 && move < 1 << 16;
      const place = legal;

      if (!open && !check && legal && best > -SURE) {
        if (quiet) {
          if (depth < 9 && place > (4 + depth * depth) >> (improving ? 0 : 1)) continue;
          if (depth < 7 && value + 90 + 90 * depth <= alpha) continue;
          if (depth < 6 && !this.holds(move, -40 * depth)) continue;
        } else if (depth < 6 && order[i] < 0 && !this.holds(move, -90 * depth)) continue;
      }

      if (!position.make(move)) continue;
      legal++;
      line[ply] = (piece << 8) | to;
      const checks = position.check();
      let score: number;
      if (legal === 1) score = -this.look(depth - 1, -beta, -alpha, ply + 1, checks, false);
      else {
        let less = 0;
        if (depth > 2 && place > (open ? 3 : 1) && !check && (quiet || order[i] < 0)) {
          less = LESS[(Math.min(depth, 63) << 6) | Math.min(place, 63)];
          if (open) less--;
          if (checks) less--;
          if (!improving) less++;
          if (quiet) less -= Math.trunc(history[(piece << 8) | to] / 6000);
          less = Math.max(0, Math.min(less, depth - 2));
        }
        score = -this.look(depth - 1 - less, -alpha - 1, -alpha, ply + 1, checks, false);
        if (score > alpha && less)
          score = -this.look(depth - 1, -alpha - 1, -alpha, ply + 1, checks, false);
        if (score > alpha && score < beta)
          score = -this.look(depth - 1, -beta, -alpha, ply + 1, checks, false);
      }
      position.unmake();
      if (this.stopped) return 0;

      if (score <= best) continue;
      best = score;
      if (score <= alpha) continue;
      alpha = score;
      bestMove = move;
      if (score < beta) continue;

      if (quiet) {
        if (killers[ply * 2] !== move) {
          killers[ply * 2 + 1] = killers[ply * 2];
          killers[ply * 2] = move;
        }
        if (line[ply - 1]) this.replies[line[ply - 1]] = move;
        // remember that this one was good here, and the quiet ones before it weren't
        const bonus = Math.min(depth * depth * 16, 1600);
        this.learn((piece << 8) | to, bonus);
        for (let j = from; j < i; j++) {
          const other = moves[j];
          const target = (other >> 8) & 255;
          if (position.board[target] === 0 && other < 1 << 16)
            this.learn((position.board[other & 255] << 8) | target, -bonus);
        }
      }
      break;
    }

    if (!legal) {
      if (missed) return check ? evaluate(position) : value;
      return check ? ply - MATE : 0;
    }
    const kind = best >= beta ? LOWER : best > first ? EXACT : UPPER;
    table[entry] = lo;
    table[entry + 1] = hi;
    table[entry + 2] = bestMove || hint;
    table[entry + 3] = (toTable(best, ply) << 16) | (depth << 8) | kind;
    return best;
  }

  /** Plays out the captures, so nothing is judged in the middle of an exchange. */
  private settle(alpha: number, beta: number, ply: number, check: boolean): number {
    const { position } = this;
    if (this.tired()) return 0;
    if (ply >= DEEPEST) return evaluate(position);
    if (position.half >= 100 ? !check || position.legal().length : position.dead()) return 0;

    const open = beta - alpha > 1;
    const { table } = this;
    const { lo, hi } = position;
    const entry = (lo & this.mask) << 2;
    let hint = 0;
    if (table[entry] === lo && table[entry + 1] === hi) {
      hint = table[entry + 2];
      if (!open) {
        const known = table[entry + 3];
        const score = fromTable(known >> 16, ply);
        const kind = known & 3;
        if (kind === EXACT || (kind === LOWER ? score >= beta : score <= alpha)) return score;
      }
    }

    const value = check ? -INFINITE : evaluate(position, alpha, beta);
    let best = value;
    const first = alpha;
    if (best >= beta) return best;
    if (best > alpha) alpha = best;

    const { moves, order } = this;
    const from = ply << 8;
    const end = position.generate(moves, from, !check);
    this.sort(from, end, hint, ply);
    let legal = 0;
    let missed = false;
    let bestMove = 0;
    for (let i = from; i < end; i++) {
      const move = this.next(i, end);
      if (this.overlook && this.overlooks(move)) {
        missed = true;
        continue;
      }
      if (!check) {
        if (order[i] < 0) break; // only captures that lose something are left
        if (move < 1 << 16 && value + 170 + VALUE[position.board[(move >> 8) & 255] & 7] <= alpha)
          continue;
      }
      if (!position.make(move)) continue;
      legal++;
      const score = -this.settle(-beta, -alpha, ply + 1, position.check());
      position.unmake();
      if (this.stopped) return 0;
      if (score <= best) continue;
      best = score;
      if (score <= alpha) continue;
      alpha = score;
      bestMove = move;
      if (score >= beta) break;
    }
    if (check && !legal) return missed ? evaluate(position) : ply - MATE;

    if (table[entry] !== lo || table[entry + 1] !== hi || !((table[entry + 3] >> 8) & 255)) {
      table[entry] = lo;
      table[entry + 1] = hi;
      table[entry + 2] = bestMove;
      table[entry + 3] =
        (toTable(best, ply) << 16) | (best >= beta ? LOWER : best > first ? EXACT : UPPER);
    }
    return best;
  }

  /** The knights to queens of the side to move. */
  private pieces(): number {
    const { board, squares, counts, turn } = this.position;
    let pieces = 0;
    for (let i = turn * 16, end = i + counts[turn]; i < end; i++)
      if ((board[squares[i]] & 7) > PAWN) pieces++;
    return pieces; // the king is one of them
  }

  private learn(at: number, bonus: number) {
    this.history[at] += bonus - Math.trunc((this.history[at] * Math.abs(bonus)) / 16384);
  }

  /** Gives each move a number: the best guess first, so most of the others needn't be looked at. */
  private sort(from: number, end: number, hint: number, ply: number) {
    const { moves, order, killers, history } = this;
    const { board } = this.position;
    const reply = this.replies[this.line[ply - 1]];
    for (let i = from; i < end; i++) {
      const move = moves[i];
      const piece = board[move & 255];
      const taken = board[(move >> 8) & 255] & 7 || (move >> 19 === 2 ? PAWN : 0);
      const promotion = (move >> 16) & 7;
      if (move === hint) order[i] = 1 << 30;
      else if (promotion && promotion !== QUEEN) order[i] = -(1 << 24);
      else if (taken || promotion) {
        const gain = VALUE[taken] * 16 + VALUE[promotion] * 16 - (piece & 7);
        order[i] = this.holds(move, 0) ? (1 << 28) + gain : gain - (1 << 26);
      } else if (move === killers[ply * 2]) order[i] = (1 << 27) + 2;
      else if (move === killers[ply * 2 + 1]) order[i] = (1 << 27) + 1;
      else if (move === reply) order[i] = 1 << 27;
      else order[i] = (1 << 20) + history[(piece << 8) | ((move >> 8) & 255)];
    }
  }

  /** Brings the best of the moves that are left to `at`. */
  private next(at: number, end: number): number {
    const { moves, order } = this;
    let best = at;
    for (let i = at + 1; i < end; i++) if (order[i] > order[best]) best = i;
    const move = moves[best];
    const value = order[best];
    moves[best] = moves[at];
    order[best] = order[at];
    moves[at] = move;
    order[at] = value;
    return move;
  }

  /** Whether the exchange that a move starts on its square brings the mover at least `margin`. */
  private holds(move: number, margin: number): boolean {
    const { board, turn } = this.position;
    const from = move & 255;
    const to = (move >> 8) & 255;
    const promotion = (move >> 16) & 7;
    const mover = board[from];
    let gain = VALUE[board[to] & 7] - margin;
    if (move >> 19 === 2) gain += VALUE[PAWN];
    if (promotion) gain += VALUE[promotion] - VALUE[PAWN];
    if (gain < 0) return false;
    let risk = VALUE[promotion || mover & 7] - gain; // what is lost if the other side takes back and that is the end
    if (risk <= 0) return true;

    this.lifted = 0;
    this.lift(from);
    if (move >> 19 === 2) this.lift(to + (turn ? 16 : -16));
    let side = turn ^ 1;
    let winning = 1; // whether the side that began is content as it stands
    for (;;) {
      const attacker = this.cheapest(to, side);
      if (!attacker) break;
      const type = board[attacker] & 7;
      winning ^= 1;
      if (type === KING) {
        // it can't take what is still covered
        if (this.cheapest(to, side ^ 1)) winning ^= 1;
        break;
      }
      risk = VALUE[type] - risk;
      if (risk < winning) break;
      this.lift(attacker);
      side ^= 1;
    }
    while (this.lifted) {
      this.lifted--;
      board[this.liftedFrom[this.lifted]] = this.liftedPiece[this.lifted];
    }
    return winning === 1;
  }

  private lifted = 0;
  private readonly liftedFrom = new Uint8Array(40);
  private readonly liftedPiece = new Uint8Array(40);

  private lift(square: number) {
    const { board } = this.position;
    this.liftedFrom[this.lifted] = square;
    this.liftedPiece[this.lifted++] = board[square];
    board[square] = 0;
  }

  /** Where the least valuable piece of a side stands that can take on `to`, or 0. */
  private cheapest(to: number, side: number): number {
    const { board } = this.position;
    const own = 8 << side;
    const back = side ? 16 : -16;
    if (board[to + back - 1] === (own | PAWN)) return to + back - 1;
    if (board[to + back + 1] === (own | PAWN)) return to + back + 1;
    for (let i = 0; i < 8; i++) if (board[to + JUMPS[i]] === (own | KNIGHT)) return to + JUMPS[i];
    let rook = 0;
    let queen = 0;
    let king = 0;
    for (let i = 7; i >= 0; i--) {
      const step = LINES[i];
      let from = to + step;
      if (board[from] === (own | KING)) king = from;
      while (board[from] === 0) from += step;
      const piece = board[from];
      if (i > 3 && piece === (own | BISHOP)) return from;
      if (i < 4 && piece === (own | ROOK)) rook = from;
      if (piece === (own | QUEEN)) queen = from;
    }
    return rook || queen || king;
  }
}

// a mate is stored as seen from its own position, not from the root
const toTable = (score: number, ply: number) =>
  score > SURE ? score + ply : score < -SURE ? score - ply : score;
const fromTable = (score: number, ply: number) =>
  score > SURE ? score - ply : score < -SURE ? score + ply : score;
