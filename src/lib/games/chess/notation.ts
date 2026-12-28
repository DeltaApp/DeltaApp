import {
  PAWN,
  Position,
  fileOf,
  fromOf,
  isCastling,
  isEnPassant,
  nameOf,
  promotionOf,
  toOf,
  typeOf,
} from './rules';

export const PIECES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
export const SIDES = ['White', 'Black'];

const takes = (position: Position, move: number) =>
  position.board[toOf(move)] !== 0 || isEnPassant(move);

/** What a move does to the other king: nothing, check or mate. */
function effect(position: Position, move: number, words: [string, string]): string {
  position.make(move);
  const text = !position.check() ? '' : position.legal().length ? words[0] : words[1];
  position.unmake();
  return text;
}

/** `e2e4`, `e7e8q`: how games are saved. */
export const longName = (move: number) =>
  nameOf(fromOf(move)) + nameOf(toOf(move)) + ['', '', 'n', 'b', 'r', 'q'][promotionOf(move)];

export const moveNamed = (position: Position, name: string) =>
  position.legal().find((move) => longName(move) === name);

/** `Nf3`, `exd5`, `O-O`, `e8=Q#`: how moves are written down. The move is still to be played. */
export function shortName(position: Position, move: number): string {
  const { board } = position;
  const from = fromOf(move);
  const to = toOf(move);
  const type = typeOf(board[from]);
  const end = effect(position, move, ['+', '#']);
  if (isCastling(move)) return (to > from ? 'O-O' : 'O-O-O') + end;

  const target = (takes(position, move) ? 'x' : '') + nameOf(to);
  if (type === PAWN) {
    const promotion = promotionOf(move);
    return (
      (target[0] === 'x' ? nameOf(from)[0] : '') +
      target +
      (promotion ? '=' + ' .NBRQ'[promotion] : '') +
      end
    );
  }

  // the file tells two of a kind apart, else the rank, else both
  const twins = position
    .legal()
    .filter(
      (other) =>
        toOf(other) === to && fromOf(other) !== from && board[fromOf(other)] === board[from],
    )
    .map(fromOf);
  const [file, rank] = nameOf(from);
  let which = '';
  if (twins.length) {
    if (!twins.some((square) => fileOf(square) === fileOf(from))) which = file;
    else if (!twins.some((square) => square >> 4 === from >> 4)) which = rank;
    else which = file + rank;
  }
  return '  NBRQK'[type] + which + target + end;
}

/** The same move in words, for people who listen: "knight g1 to f3", "pawn e4 takes knight on d5, check". */
export function spoken(position: Position, move: number): string {
  const { board } = position;
  const from = fromOf(move);
  const to = toOf(move);
  const end = effect(position, move, [', check', ', checkmate']);
  if (isCastling(move)) return `castles ${to > from ? 'kingside' : 'queenside'}${end}`;

  const taken = PIECES[typeOf(board[to]) || PAWN];
  const promotion = promotionOf(move);
  return (
    `${PIECES[typeOf(board[from])]} ${nameOf(from)} ` +
    (takes(position, move) ? `takes ${taken} on ${nameOf(to)}` : `to ${nameOf(to)}`) +
    (isEnPassant(move) ? ' en passant' : '') +
    (promotion ? ` and becomes a ${PIECES[promotion]}` : '') +
    end
  );
}

export interface Players {
  white: string;
  black: string;
  /** when the game was started, in milliseconds */
  started: number;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
}

/** The game as text that other chess programs read. */
export function pgn(names: string[], { white, black, started, result }: Players): string {
  const day = new Date(started);
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('.');
  const tags = {
    Event: 'Casual game',
    Site: 'Delta',
    Date: date,
    Round: '-',
    White: white,
    Black: black,
    Result: result,
  };

  const lines = [''];
  const words = names.flatMap((name, i) => (i % 2 ? [name] : [`${i / 2 + 1}.`, name]));
  for (const word of [...words, result]) {
    const line = lines[lines.length - 1];
    if (line.length + word.length >= 80) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return `${Object.entries(tags)
    .map(([tag, value]) => `[${tag} "${value}"]\n`)
    .join('')}\n${lines.join('\n')}\n`;
}
