#!/usr/bin/env node
import { Command } from 'commander'
import { register as awaitReview } from './commands/awaitReview.js'
import { register as init } from './commands/init.js'
import { register as newCmd } from './commands/new.js'
import { register as progress } from './commands/progress.js'
import { register as reply } from './commands/reply.js'
import { register as render } from './commands/render.js'
import { register as serve } from './commands/serve.js'
import { register as stop } from './commands/stop.js'
import { register as thread } from './commands/thread.js'
import { register as validate } from './commands/validate.js'

const program = new Command().name('threatify').description('threat modelling workspace')
for (const register of [newCmd, init, validate, progress, render, awaitReview, reply, serve, stop, thread]) register(program)
await program.parseAsync(process.argv)
