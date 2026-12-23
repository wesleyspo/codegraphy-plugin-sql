export type TokenType =
  | "word"
  | "identifier"
  | "dot"
  | "lparen"
  | "rparen"
  | "comma"
  | "semicolon"
  | "at"
  | "string"
  | "slash"
  | "include"
  | "dollar_end"
  | "other";

export interface Token {
  type: TokenType;
  value: string;
  upper: string;
  line: number;
  column: number;
  docComment?: string;
}

export interface TokenizeResult {
  tokens: Token[];
  anomalies: Array<{ line: number; message: string }>;
}

function isWordStart(ch: string): boolean {
  return /[A-Za-z_#]/.test(ch);
}

function isWordPart(ch: string): boolean {
  return /[A-Za-z0-9_#$]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isDollarTagPart(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function isIncludePathPart(ch: string): boolean {
  return ch !== "\n" && ch !== "\r" && ch !== ";";
}

function peek(source: string, index: number): string {
  return source[index] ?? "";
}

function trimDocComment(text: string): string | undefined {
  const cleaned = text
    .replace(/^\s+|\s+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned) {
    return undefined;
  }
  return cleaned.length > 400 ? `${cleaned.slice(0, 397)}...` : cleaned;
}

function looksLikeIncludePath(path: string): boolean {
  if (!path) {
    return false;
  }
  if (path.includes("/") || path.includes("\\") || path.includes(".")) {
    return true;
  }
  return false;
}

function qQuoteCloser(opener: string): string {
  switch (opener) {
    case "[":
      return "]";
    case "{":
      return "}";
    case "(":
      return ")";
    case "<":
      return ">";
    default:
      return opener;
  }
}

/**
 * Tokenize SQL while discarding comments. String literals are retained as
 * `string` tokens so dynamic SQL can be inspected. Dollar-quoted bodies
 * (`$$ ... $$`, `$tag$ ... $tag$`) stay visible so PL/pgSQL can be analyzed.
 * Line numbers remain 1-indexed and exact.
 */
export function tokenizeSqlDetailed(source: string): TokenizeResult {
  const tokens: Token[] = [];
  const anomalies: Array<{ line: number; message: string }> = [];
  const length = source.length;
  let index = 0;
  let line = 1;
  let column = 1;
  let pendingDoc: string | undefined;
  let tokensOnLine = 0;
  let tokenLineCursor = 1;

  const push = (type: TokenType, value: string, tokenLine: number, tokenColumn: number): void => {
    if (tokenLine !== tokenLineCursor) {
      tokensOnLine = 0;
      tokenLineCursor = tokenLine;
    }
    const token: Token = {
      type,
      value,
      upper: value.toUpperCase(),
      line: tokenLine,
      column: tokenColumn,
    };
    if (pendingDoc) {
      token.docComment = pendingDoc;
      pendingDoc = undefined;
    }
    tokens.push(token);
    tokensOnLine += 1;
  };

  const advance = (): string => {
    const ch = source[index] ?? "";
    index += 1;
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return ch;
  };

  const restOfLineIsWhitespace = (): boolean => {
    let cursor = index;
    while (cursor < length) {
      const ch = source[cursor] ?? "";
      if (ch === "\n") {
        return true;
      }
      if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\f" && ch !== "\v") {
        return false;
      }
      cursor += 1;
    }
    return true;
  };

  const readQuoted = (quote: string): { value: string; closed: boolean } => {
    let value = "";
    let closed = false;
    while (index < length) {
      const current = advance();
      if (current === quote) {
        if (peek(source, index) === quote) {
          value += quote;
          advance();
          continue;
        }
        closed = true;
        break;
      }
      value += current;
    }
    return { value, closed };
  };

  while (index < length) {
    const ch = peek(source, index);

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      advance();
      continue;
    }

    if (ch === "-" && peek(source, index + 1) === "-") {
      advance();
      advance();
      let text = "";
      while (index < length && peek(source, index) !== "\n") {
        text += advance();
      }
      const doc = trimDocComment(text);
      if (doc) {
        pendingDoc = pendingDoc ? `${pendingDoc} ${doc}` : doc;
      }
      continue;
    }

    if (ch === "/" && peek(source, index + 1) === "*") {
      const startLine = line;
      advance();
      advance();
      let depth = 1;
      let text = "";
      while (index < length && depth > 0) {
        if (peek(source, index) === "/" && peek(source, index + 1) === "*") {
          text += advance();
          text += advance();
          depth += 1;
          continue;
        }
        if (peek(source, index) === "*" && peek(source, index + 1) === "/") {
          advance();
          advance();
          depth -= 1;
          continue;
        }
        text += advance();
      }
      if (depth > 0) {
        anomalies.push({ line: startLine, message: "Unclosed block comment" });
      }
      const doc = trimDocComment(text.replace(/\/\*|\*\//g, " "));
      if (doc) {
        pendingDoc = pendingDoc ? `${pendingDoc} ${doc}` : doc;
      }
      continue;
    }

    if (ch === "'") {
      const startLine = line;
      const tokenColumn = column;
      advance();
      const quoted = readQuoted("'");
      if (!quoted.closed) {
        anomalies.push({ line: startLine, message: "Unclosed string literal" });
      }
      push("string", quoted.value, startLine, tokenColumn);
      continue;
    }

    if (ch === "$") {
      const start = index;
      const startLine = line;
      const startColumn = column;
      let cursor = index + 1;
      let tag = "";
      while (cursor < length && isDollarTagPart(source[cursor] ?? "")) {
        tag += source[cursor];
        cursor += 1;
      }
      if (source[cursor] === "$" && (tag.length === 0 || !isDigit(tag[0] ?? ""))) {
        const delimiter = `$${tag}$`;
        index = cursor + 1;
        column += delimiter.length;
        const closeAt = source.indexOf(delimiter, index);
        const bodyEnd = closeAt >= 0 ? closeAt : length;
        const body = source.slice(index, bodyEnd);
        const inner = tokenizeSqlDetailed(body);
        for (const token of inner.tokens) {
          const shifted: Token = {
            ...token,
            line: token.line + startLine - 1,
          };
          tokens.push(shifted);
        }
        for (const anomaly of inner.anomalies) {
          anomalies.push({
            line: anomaly.line + startLine - 1,
            message: anomaly.message,
          });
        }
        if (closeAt >= 0) {
          const consumed = source.slice(index, closeAt + delimiter.length);
          for (const bodyCh of consumed) {
            if (bodyCh === "\n") {
              line += 1;
              column = 1;
            } else {
              column += 1;
            }
          }
          index = closeAt + delimiter.length;
          push("dollar_end", delimiter, line, column);
        } else {
          anomalies.push({ line: startLine, message: `Unclosed dollar-quoted block ${delimiter}` });
          for (const bodyCh of source.slice(index)) {
            if (bodyCh === "\n") {
              line += 1;
              column = 1;
            } else {
              column += 1;
            }
          }
          index = length;
        }
        continue;
      }

      index = start;
      line = startLine;
      column = startColumn;
      const tokenLine = line;
      const tokenColumn = column;
      let value = advance();
      while (index < length && isDigit(peek(source, index))) {
        value += advance();
      }
      push("word", value, tokenLine, tokenColumn);
      continue;
    }

    if (ch === "[") {
      const tokenLine = line;
      const tokenColumn = column;
      const startLine = line;
      advance();
      let value = "";
      let closed = false;
      while (index < length) {
        const current = advance();
        if (current === "]") {
          if (peek(source, index) === "]") {
            value += "]";
            advance();
            continue;
          }
          closed = true;
          break;
        }
        value += current;
      }
      if (!closed) {
        anomalies.push({ line: startLine, message: "Unclosed bracket identifier" });
      }
      push("identifier", value, tokenLine, tokenColumn);
      continue;
    }

    if (ch === '"') {
      const tokenLine = line;
      const tokenColumn = column;
      const startLine = line;
      advance();
      const quoted = readQuoted('"');
      if (!quoted.closed) {
        anomalies.push({ line: startLine, message: "Unclosed quoted identifier" });
      }
      push("identifier", quoted.value, tokenLine, tokenColumn);
      continue;
    }

    if (ch === ".") {
      push("dot", ".", line, column);
      advance();
      continue;
    }
    if (ch === "(") {
      push("lparen", "(", line, column);
      advance();
      continue;
    }
    if (ch === ")") {
      push("rparen", ")", line, column);
      advance();
      continue;
    }
    if (ch === ",") {
      push("comma", ",", line, column);
      advance();
      continue;
    }
    if (ch === ";") {
      push("semicolon", ";", line, column);
      advance();
      continue;
    }
    if (ch === "@") {
      const tokenLine = line;
      const tokenColumn = column;
      const firstOnLine = tokensOnLine === 0 || tokenLineCursor !== tokenLine;
      let value = advance();
      if (peek(source, index) === "@") {
        value += advance();
      }

      if (firstOnLine) {
        let path = "";
        if (peek(source, index) === '"' || peek(source, index) === "'") {
          const quote = advance();
          const quoted = readQuoted(quote);
          path = quoted.value;
        } else {
          while (index < length && isIncludePathPart(peek(source, index))) {
            path += advance();
          }
        }
        path = path.replace(/^\s+|\s+$/g, "");
        if (looksLikeIncludePath(path)) {
          push("include", path, tokenLine, tokenColumn);
          continue;
        }
        if (path) {
          // Rewind path consumption by re-lexing from the original @.
          // Fall through using the already-consumed @ / @@ prefix plus path as a word
          // only when the path is a simple identifier (T-SQL variable).
          if (/^[A-Za-z_#][A-Za-z0-9_#$]*$/.test(path)) {
            push("word", `${value}${path}`, tokenLine, tokenColumn);
            continue;
          }
        }
      }

      if (isWordStart(peek(source, index)) || peek(source, index) === "_") {
        while (index < length && isWordPart(peek(source, index))) {
          value += advance();
        }
        push("word", value, tokenLine, tokenColumn);
      } else if (value === "@") {
        push("at", "@", tokenLine, tokenColumn);
      } else {
        push("word", value, tokenLine, tokenColumn);
      }
      continue;
    }

    if (isWordStart(ch)) {
      const tokenLine = line;
      const tokenColumn = column;
      let value = advance();
      while (index < length && isWordPart(peek(source, index))) {
        value += advance();
      }
      const upper = value.toUpperCase();
      if ((upper === "Q" || upper === "NQ") && peek(source, index) === "'") {
        advance();
        const opener = peek(source, index);
        if (!opener) {
          anomalies.push({ line: tokenLine, message: "Unclosed string literal" });
          push("string", "", tokenLine, tokenColumn);
          continue;
        }
        advance();
        const closer = qQuoteCloser(opener);
        let body = "";
        let closed = false;
        while (index < length) {
          const current = advance();
          if (current === closer && peek(source, index) === "'") {
            advance();
            closed = true;
            break;
          }
          body += current;
        }
        if (!closed) {
          anomalies.push({ line: tokenLine, message: "Unclosed string literal" });
        }
        push("string", body, tokenLine, tokenColumn);
        continue;
      }
      push("word", value, tokenLine, tokenColumn);
      continue;
    }

    if (isDigit(ch)) {
      const tokenLine = line;
      const tokenColumn = column;
      let value = advance();
      while (index < length && (isDigit(peek(source, index)) || peek(source, index) === ".")) {
        if (peek(source, index) === "." && !isDigit(peek(source, index + 1))) {
          break;
        }
        value += advance();
      }
      push("other", value, tokenLine, tokenColumn);
      continue;
    }

    if (ch === "/") {
      const tokenLine = line;
      const tokenColumn = column;
      const firstOnLine = tokensOnLine === 0 || tokenLineCursor !== tokenLine;
      advance();
      if (firstOnLine && restOfLineIsWhitespace()) {
        push("slash", "/", tokenLine, tokenColumn);
      } else {
        push("other", "/", tokenLine, tokenColumn);
      }
      continue;
    }

    push("other", advance(), line, column - 1);
  }

  return { tokens, anomalies };
}

export function tokenizeSql(source: string): Token[] {
  return tokenizeSqlDetailed(source).tokens;
}
