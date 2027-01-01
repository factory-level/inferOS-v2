import { startPickerDemo } from './server.ts'

const demo = await startPickerDemo()
process.stdout.write(`Agent picker demo (simulated): ${demo.url}\nPress Ctrl+C to stop.\n`)
