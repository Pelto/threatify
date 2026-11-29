import { z } from 'zod'

// The page's CSP forbids eval; zod 4 would otherwise probe `Function('')` for its JIT fast path and log a CSP error.
z.config({ jitless: true })
