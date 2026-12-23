export type TokenType =
  | "word"
  | "identifier"
  | "dot"
  | "lparen"
  | "rparen"
  | "comma"
  | "semicolon"
  | "other";

export interface Token {
  type: TokenType;
  value: string;
  upper: string;
  line: number;
}

function isWordStart(ch: string): boolean {
  return /[A-Za-z_@#]/.test(ch);
}

function isWordPart(ch: string): boolean {
  return /[A-Za-z0-9_@#$]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isDollarTagPart(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function peek(source: string, index: number): string {
  return source[index] ?? "";
}

/**
 * Tokenize SQL while discarding comments and ordinary string literals.
 * Dollar-quoted bodies (`$$ ... $$`, `$tag$ ... $tag$`) stay visible so
 * PL/pgSQL can be analyzed. Line numbers remain 1-indexed and exact.
 */
export function tokenizeSql(source: string): Token[] {
  const tokens: Token[] = [];
  const length = source.length;
  let index = 0;
  let line = 1;

  const push = (type: TokenType, value: string, tokenLine: number): void => {
    tokens.push({
      type,
      value,
      upper: value.toUpperCase(),
      line: tokenLine,
    });
  };

  const advance = (): string => {
    const ch = source[index] ?? "";
    index += 1;
    if (ch === "\n") {
      line += 1;
    }
    return ch;
  };

  while (index < length) {
    const ch = peek(source, index);

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      advance();
      continue;
    }

    // Line comment
    if (ch === "-" && peek(source, index + 1) === "-") {
      advance();
      advance();
      while (index < length && peek(source, index) !== "\n") {
        advance();
      }
      continue;
    }

    // Block comment. Nested comments are accepted (PostgreSQL).
    if (ch === "/" && peek(source, index + 1) === "*") {
      advance();
      advance();
      let depth = 1;
      while (index < length && depth > 0) {
        if (peek(source, index) === "/" && peek(source, index + 1) === "*") {
          advance();
          advance();
          depth += 1;
          continue;
        }
        if (peek(source, index) === "*" && peek(source, index + 1) === "/") {
          advance();
          advance();
          depth -= 1;
          continue;
        }
        advance();
      }
      continue;
    }

    // Standard string: '...' with '' escape. Also E'...' / N'...' prefixes
    // are handled as a word followed by this string.
    if (ch === "'") {
      advance();
      while (index < length) {
        const current = advance();
        if (current === "'") {
          if (peek(source, index) === "'") {
            advance();
            continue;
          }
          break;
        }
      }
      continue;
    }

    // PostgreSQL dollar quoting: $$...$$ or $tag$...$tag$
    if (ch === "$") {
      const start = index;
      const startLine = line;
      let cursor = index + 1;
      let tag = "";
      while (cursor < length && isDollarTagPart(source[cursor] ?? "")) {
        tag += source[cursor];
        cursor += 1;
      }
      if (source[cursor] === "$" && (tag.length === 0 || !isDigit(tag[0] ?? ""))) {
        const delimiter = `$${tag}$`;
        index = cursor + 1;
        const closeAt = source.indexOf(delimiter, index);
        const bodyEnd = closeAt >= 0 ? closeAt : length;
        const body = source.slice(index, bodyEnd);
        const inner = tokenizeSql(body);
        for (const token of inner) {
          tokens.push({
            ...token,
            line: token.line + startLine - 1,
          });
        }
        if (closeAt >= 0) {
          const consumed = source.slice(index, closeAt + delimiter.length);
          for (const bodyCh of consumed) {
            if (bodyCh === "\n") {
              line += 1;
            }
          }
          index = closeAt + delimiter.length;
        } else {
          for (const bodyCh of source.slice(index)) {
            if (bodyCh === "\n") {
              line += 1;
            }
          }
          index = length;
        }
        continue;
      }

      // Not a dollar quote: $1, $, or incomplete tag.
      index = start;
      const tokenLine = line;
      let value = advance();
      while (index < length && isDigit(peek(source, index))) {
        value += advance();
      }
      push("word", value, tokenLine);
      continue;
    }

    // T-SQL bracket identifier: [dbo]
    if (ch === "[") {
      const tokenLine = line;
      advance();
      let value = "";
      while (index < length) {
        const current = advance();
        if (current === "]") {
          if (peek(source, index) === "]") {
            value += "]";
            advance();
            continue;
          }
          break;
        }
        value += current;
      }
      push("identifier", value, tokenLine);
      continue;
    }

    // Quoted identifier: "public" with "" escape
    if (ch === '"') {
      const tokenLine = line;
      advance();
      let value = "";
      while (index < length) {
        const current = advance();
        if (current === '"') {
          if (peek(source, index) === '"') {
            value += '"';
            advance();
            continue;
          }
          break;
        }
        value += current;
      }
      push("identifier", value, tokenLine);
      continue;
    }

    if (ch === ".") {
      push("dot", ".", line);
      advance();
      continue;
    }
    if (ch === "(") {
      push("lparen", "(", line);
      advance();
      continue;
    }
    if (ch === ")") {
      push("rparen", ")", line);
      advance();
      continue;
    }
    if (ch === ",") {
      push("comma", ",", line);
      advance();
      continue;
    }
    if (ch === ";") {
      push("semicolon", ";", line);
      advance();
      continue;
    }

    if (isWordStart(ch) || (ch === "@" && peek(source, index + 1) === "@")) {
      const tokenLine = line;
      let value = advance();
      while (index < length && isWordPart(peek(source, index))) {
        value += advance();
      }
      push("word", value, tokenLine);
      continue;
    }

    if (isDigit(ch)) {
      const tokenLine = line;
      let value = advance();
      while (index < length && (isDigit(peek(source, index)) || peek(source, index) === ".")) {
        // Keep dotted numbers together, but a trailing dot before an identifier
        // is rare in SQL numeric literals.
        if (peek(source, index) === "." && !isDigit(peek(source, index + 1))) {
          break;
        }
        value += advance();
      }
      push("other", value, tokenLine);
      continue;
    }

    push("other", advance(), line);
  }

  return tokens;
}
