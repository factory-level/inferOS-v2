import { z } from 'zod'
import { parseCounter, type Action, type Counter } from '../../infra/host-clients/counter.ts'
import { Mismatch, parseJson } from '../workshop-journey/outcome.ts'

export const CLIENT_FILE = 'client.js'
export const SERVER_FILE = 'server.js'

/** The count lives in the page, so the server has nothing to do. */
export const SERVER_SOURCE = 'import { DurableObject } from "cloudflare:workers"\nexport class Gadget extends DurableObject {}\n'

/** Light tint and a dark accent. White text on each accent passes WCAG AA. */
const PALETTE: Record<Counter['color'], { tint: string; accent: string }> = {
  blue: { tint: '#eff6ff', accent: '#1d4ed8' },
  green: { tint: '#f0fdf4', accent: '#166534' },
  purple: { tint: '#faf5ff', accent: '#7e22ce' },
}

const PREFIX = 'const design = '

/** Checks a design again at this boundary. The increment decides the action: 1 to create, 2 to edit. */
export const checkDesign = (action: Action, design: unknown): Counter => parseCounter(action, JSON.stringify(design) ?? '')

/** The whole UI. The design is the only part that varies, and it is written as data on the first line. */
export function clientSource({ title, label, increment, color }: Counter): string {
  const { tint, accent } = PALETTE[color]
  return `${PREFIX}${JSON.stringify({ title, label, increment, color })}

const css = \`
  :root { color-scheme: light }
  * { box-sizing: border-box }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    background: ${tint}; color: #111827; font-family: system-ui, sans-serif }
  main { width: 100%; max-width: 360px; padding: 32px 24px; display: grid; gap: 20px; justify-items: center;
    background: #fff; border: 1px solid #e5e7eb; border-radius: 16px; text-align: center }
  h1 { margin: 0; font-size: 20px; line-height: 1.3; overflow-wrap: anywhere }
  output { font-size: 72px; font-weight: 700; line-height: 1; color: ${accent};
    font-variant-numeric: tabular-nums; max-width: 100%; overflow-wrap: anywhere }
  button { width: 100%; min-height: 48px; padding: 12px 20px; border: 0; border-radius: 10px;
    background: ${accent}; color: #fff; font: inherit; font-weight: 600; cursor: pointer }
  button:hover { filter: brightness(0.9) }
  button:focus-visible { outline: 3px solid ${accent}; outline-offset: 3px }
\`

export default {
  main() {
    const make = (tag, text) => {
      const element = document.createElement(tag)
      element.textContent = text
      return element
    }
    let count = 0
    const heading = make('h1', design.title)
    const output = make('output', String(count))
    const button = make('button', design.label)
    button.type = 'button'
    button.addEventListener('click', () => {
      count += design.increment
      output.textContent = String(count)
    })
    const card = document.createElement('main')
    card.append(heading, output, button)
    document.head.append(make('style', css))
    document.body.replaceChildren(card)
  },
}
`
}

/**
 * The design a stored \`client.js\` holds. Rendering it again must give the same text, so a file with
 * any other code in it is refused.
 */
export function readDesign(stored: string): Counter {
  const line = stored.split('\n', 1)[0] ?? ''
  if (line.startsWith(PREFIX)) {
    const data = parseJson(line.slice(PREFIX.length), 'the stored design')
    const increment = z.object({ increment: z.number() }).safeParse(data)
    const design = checkDesign(increment.data?.increment === 2 ? 'edit' : 'create', data)
    if (clientSource(design) === stored) return design
  }
  throw new Mismatch('the stored Gadget is not one this adapter wrote')
}
