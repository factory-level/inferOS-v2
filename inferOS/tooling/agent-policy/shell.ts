import { basename } from 'node:path'

/** One simple command, with quotes removed and wrappers such as `env` or `timeout` taken off. */
export interface ShellCommand {
  program: string
  args: string[]
  /** Files it is redirected to. */
  writes: string[]
}

const SHELL = /^(?:ba|da|z|k)?sh$/
/** Programs that run their arguments as a command. */
const WRAPPER =
  /^(?:!|bunx|builtin|command|corepack|do|doas|else|env|exec|if|ionice|nice|nohup|npx|pnpx|setsid|stdbuf|sudo|then|time|timeout|until|watch|while|xargs)$/
const RUNNER = /^(?:bun|npm|pnpm|vp|yarn)$/
const HEREDOC = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2(?=\n|$)|$)/g

/**
 * Lists the simple commands inside a shell command line, including those in substitutions and in
 * `sh -c` strings. It reads what is written, so a command built from variables or run by a script
 * is not seen. The sandbox has to stop those.
 */
export function readShell(text: string, depth = 0): ShellCommand[] {
  if (depth > 5) throw new Error('shell command is nested too deeply to check')
  const nested: string[] = []
  const line = text.replace(/\\\n/g, ' ').replace(HEREDOC,
    (all: string, quote: string, _name: string, rest: string, body: string, offset: number, whole: string) => {
      const start = whole.slice(whole.lastIndexOf('\n', offset) + 1, offset)
      if (/(?:^|[\s/;|&])(?:ba|da|z|k)?sh\b/.test(start + rest)) nested.push(body)
      else if (quote === '') nested.push(...substitutions(body))
      return rest
    })
  const commands = split(line).flatMap(({ words, writes, quoted }) => {
    nested.push(...quoted.flatMap(substitutions))
    return unwrap(words, writes, nested)
  })
  return [...commands, ...nested.flatMap((inner) => readShell(inner, depth + 1))]
}

function substitutions(text: string): string[] {
  return [...text.matchAll(/\$\(([\s\S]*?)\)|`([^`]*)`/g)].map((match) => match[1] ?? match[2] ?? '')
}

interface Segment { words: string[]; writes: string[]; quoted: string[] }

function split(line: string): Segment[] {
  const segments: Segment[] = []
  let segment: Segment = { words: [], writes: [], quoted: [] }
  let word: string | undefined
  let redirect: 'read' | 'write' | undefined
  const endWord = () => {
    if (word === undefined) return
    if (redirect === 'write') segment.writes.push(word)
    else segment.words.push(word)
    word = redirect = undefined
  }
  const endSegment = () => {
    endWord()
    redirect = undefined
    if (segment.words.length > 0 || segment.writes.length > 0) segments.push(segment)
    segment = { words: [], writes: [], quoted: [] }
  }
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i)
    if (char === "'" || char === '"') {
      let text = ''
      for (i++; i < line.length && line[i] !== char; i++) {
        if (char === '"' && line[i] === '\\' && /["\\$`]/.test(line[i + 1] ?? '')) i++
        text += line[i]
      }
      if (char === '"') segment.quoted.push(text)
      word = (word ?? '') + text
    } else if (char === '\\') {
      word = (word ?? '') + (line[++i] ?? '')
    } else if (char === '>' || char === '<') {
      if (word !== undefined && /^\d+$/.test(word)) word = undefined
      endWord()
      while (/[<>|&]/.test(line[i + 1] ?? '')) i++
      redirect = char === '>' ? 'write' : 'read'
    } else if (char === '&' && line[i + 1] === '>') {
      endWord()
    } else if (/[;&|\n(){}`]/.test(char)) {
      // Braces inside a word are an expansion such as {a,b}, not a group.
      if (/[{}]/.test(char) && word !== undefined) word += char
      else endSegment()
    } else if (/\s/.test(char)) {
      endWord()
    } else if (char === '#' && word === undefined) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++
    } else {
      word = (word ?? '') + char
    }
  }
  endSegment()
  return segments
}

function unwrap(words: string[], writes: string[], nested: string[]): ShellCommand[] {
  const start = words.findIndex((word) => !/^\w+\+?=/.test(word))
  const [first, ...args] = start < 0 ? [] : words.slice(start)
  if (first === undefined) return [{ program: '', args: words, writes }]
  const program = basename(first)
  if (SHELL.test(program)) {
    const flag = args.findIndex((arg) => /^-\w*c$/.test(arg))
    if (flag >= 0) nested.push(args[flag + 1] ?? '')
  }
  if (program === 'eval') nested.push(args.join(' '))
  const found: ShellCommand[] = [{ program, args, writes }]
  // Wrapper options may take values, so every later word is tried as the wrapped program.
  if (WRAPPER.test(program) || (RUNNER.test(program) && args.some((arg) => /^(?:exec|dlx|x)$/.test(arg)))) {
    for (const [index, arg] of args.entries()) {
      found.push({ program: basename(arg), args: args.slice(index + 1), writes: [] })
      if (SHELL.test(basename(arg))) unwrap(args.slice(index), [], nested)
    }
  }
  return found
}
