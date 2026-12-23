#!/usr/bin/env python3
"""Fills a throwaway HOME with invented Claude Code sessions. usage: demo.py <demo dir>

The daemon sees <demo dir>/home as /home/alex. `claudio init` has already run in it (see run.sh).
A session the daemon holds is listed in reopen.json, which makes the daemon open it on start, and has a script of
messages in .claude/demo/<session>.json, which the stand-in `claude` plays.
"""
import base64
import io
import json
import os
import random
import sys
import time
import uuid

from PIL import Image, ImageDraw

demo = sys.argv[1]
real = os.path.join(demo, 'home')
home = '/home/alex'
state = os.path.join(real, '.local/state/claudio')
now = time.time()
random.seed(7)

MODEL = 'claude-opus-5-6'
HAIKU = 'claude-haiku-5-5'


def write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as file:
        json.dump(value, file, indent=2)


def hex_id(length):
    return '%0*x' % (length, random.getrandbits(length * 4))


def new_uuid():
    return str(uuid.UUID(int=random.getrandbits(128), version=4))


def iso(t):
    return time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(t)) + '.%03dZ' % int(t % 1 * 1000)


def png(image):
    buffer = io.BytesIO()
    image.save(buffer, 'PNG')
    return base64.b64encode(buffer.getvalue()).decode()


def garden(w, h, seed):
    rnd = random.Random(seed)
    image = Image.new('RGB', (w, h), (34, 52, 40))
    draw = ImageDraw.Draw(image)
    t = 16
    for y in range(0, h, t):
        for x in range(0, w, t):
            draw.rectangle([x, y, x + t - 1, y + t - 1], fill=rnd.choice([(74, 140, 72), (84, 152, 80), (66, 128, 66)]))
    draw.rectangle([0, h // 2, w, h // 2 + 2 * t - 1], fill=(150, 110, 70))
    for _ in range(40):
        x, y = rnd.randrange(0, w, t), rnd.randrange(0, h, t)
        draw.rectangle([x + 5, y + 5, x + 10, y + 10], fill=rnd.choice([(235, 90, 110), (250, 210, 80), (170, 120, 240), (255, 255, 255)]))
        draw.rectangle([x + 7, y + 11, x + 8, y + 15], fill=(40, 90, 40))
    draw.rectangle([w // 2 - 8, h // 2 - 24, w // 2 + 8, h // 2 - 1], fill=(90, 130, 220))
    draw.rectangle([w // 2 - 5, h // 2 - 32, w // 2 + 5, h // 2 - 24], fill=(245, 205, 170))
    return image


for folder in ['code/weather-api/src/routes', 'code/weather-api/src/cache', 'code/weather-api/tests',
               'code/pixel-garden/src/sprites', 'code/pixel-garden/screenshots', 'code/dotfiles/nvim',
               'code/blog/posts', 'notes/reading', 'Documents', 'Downloads', '.claude/sessions']:
    os.makedirs(os.path.join(real, folder), exist_ok=True)

shown = garden(480, 270, 1)
shown.save(os.path.join(real, 'code/pixel-garden/screenshots/watering.png'))
SHOWN_PNG = png(shown.resize((960, 540), Image.NEAREST))
ATTACHED_PNG = png(garden(320, 180, 2).resize((640, 360), Image.NEAREST))


class Transcript:
    """The rows of one conversation: a session's, or a subagent's when `agent` is its id."""

    def __init__(self, cwd, branch, session_id=None, agent=None, model=MODEL, effort='high'):
        self.id = session_id if session_id is not None else new_uuid()
        self.cwd = f'{home}/{cwd}'
        self.branch = branch
        self.agent = agent
        self.model = model
        self.effort = effort
        self.t = 0.0
        self.rows = []

    def _row(self, kind, message, after, **extra):
        self.t += after
        self.rows.append({
            'parentUuid': self.rows[-1]['uuid'] if self.rows else None,
            'isSidechain': self.agent is not None,
            **({'agentId': self.agent} if self.agent is not None else {}),
            'type': kind, 'message': message, 'uuid': new_uuid(), 'timestamp': self.t,
            'userType': 'external', 'entrypoint': 'cli', 'cwd': self.cwd, 'sessionId': self.id,
            'version': '2.1.0', 'gitBranch': self.branch, **extra,
        })

    def user(self, text, image=False, after=120):
        content = [{'type': 'text', 'text': text}]
        if image:
            content += [{'type': 'text', 'text': '[Image #1]'},
                        {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': ATTACHED_PNG}}]
        self._row('user', {'role': 'user', 'content': content}, after)

    def _assistant(self, block):
        self._row('assistant', {'id': f'msg_demo{hex_id(20)}', 'type': 'message', 'role': 'assistant', 'model': self.model,
                                'content': [block], 'stop_reason': None, 'stop_sequence': None,
                                'usage': {'input_tokens': 1200, 'output_tokens': 300}},
                  random.uniform(4, 14), effort=self.effort)

    def say(self, text):
        self._assistant({'type': 'text', 'text': text})

    def call(self, name, args):
        """A tool call that has not answered. Returns its id."""
        tool_id = f'toolu_demo{hex_id(16)}'
        self._assistant({'type': 'tool_use', 'id': tool_id, 'name': name, 'input': args})
        return tool_id

    def tool(self, name, args, result):
        tool_id = self.call(name, args)
        self._row('user', {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': tool_id, 'content': result, 'is_error': False}]},
                  random.uniform(1, 6))
        return tool_id

    def save(self, path, minutes_ago):
        """Writes the rows, moved in time so that the last one was written `minutes_ago`."""
        end = now - minutes_ago * 60
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as file:
            for row in self.rows:
                file.write(json.dumps({**row, 'timestamp': iso(end - self.t + row['timestamp'])}) + '\n')
        os.utime(path, (end, end))


sessions = {}
names = {}
held = []


def project_dir(transcript):
    return os.path.join(real, '.claude/projects', ''.join(c if c.isalnum() else '-' for c in transcript.cwd))


def finish(key, transcript, minutes_ago, name=None):
    transcript.save(os.path.join(project_dir(transcript), f'{transcript.id}.jsonl'), minutes_ago)
    sessions[key] = transcript.id
    if name is not None:
        names[transcript.id] = {'title': name}


def hold(transcript, messages, touch=(), mode='acceptEdits', effort='high'):
    """Has the daemon hold the session, and the stand-in `claude` print `messages` once it is open."""
    held.append({'sessionId': transcript.id, 'cut': False, 'model': 'opus', 'effort': effort, 'permissionMode': mode, 'queue': [], 'interrupted': False})
    write_json(os.path.join(real, '.claude/demo', f'{transcript.id}.json'), {'messages': messages, 'touch': list(touch), 'cwd': transcript.cwd, 'mode': mode})


def turn(state_name):
    return {'type': 'system', 'subtype': 'session_state_changed', 'state': state_name}


def ask(tool, args, tool_id, suggestions=None):
    return {'type': 'control_request', 'request_id': hex_id(12), 'request': {
        'subtype': 'can_use_tool', 'tool_name': tool, 'input': args, 'tool_use_id': tool_id,
        **({'permission_suggestions': suggestions} if suggestions is not None else {})}}


# Held by the daemon, between turns.
s = Transcript('code/weather-api', 'feat/rate-limit')
s.user('The /forecast endpoint gets hammered by one client polling every second. Add per-API-key rate limiting, 60 requests per minute, and return a proper 429 with Retry-After.')
s.say("I'll look at how the routes and middleware are wired first.")
s.tool('Glob', {'pattern': 'src/**/*.ts'}, 'src/app.ts\nsrc/routes/forecast.ts\nsrc/routes/current.ts\nsrc/cache/memory.ts\nsrc/auth.ts')
s.tool('Read', {'file_path': f'{s.cwd}/src/app.ts'}, "import express from 'express';\nimport { apiKey } from './auth';\nimport forecast from './routes/forecast';\n\nexport const app = express();\napp.use(apiKey);\napp.use('/forecast', forecast);\n")
s.say("Requests are already tagged with `req.apiKey` by the auth middleware, so the limiter can key on that. I'll add a small fixed-window limiter instead of pulling in a dependency.")
s.tool('Write', {'file_path': f'{s.cwd}/src/rateLimit.ts', 'content': "import type { RequestHandler } from 'express';\n\nconst WINDOW_MS = 60_000;\nconst windows = new Map<string, { start: number; count: number }>();\n"}, f'File created successfully at: {s.cwd}/src/rateLimit.ts')
s.tool('Edit', {'file_path': f'{s.cwd}/src/app.ts', 'old_string': "app.use('/forecast', forecast);", 'new_string': "app.use('/forecast', rateLimit, forecast);"}, 'The file has been updated.')
s.tool('Bash', {'command': 'npm test -- rateLimit', 'description': 'Run the rate limit tests'}, ' PASS  tests/rateLimit.test.ts\n  rate limit\n    ✓ allows 60 requests in a window (12 ms)\n    ✓ answers 429 with Retry-After on the 61st (3 ms)\n    ✓ opens a new window after a minute (2 ms)\n\nTests: 3 passed, 3 total')
s.say("Done. `/forecast` is now limited to **60 requests per minute per API key**.\n\n"
      "| File | Change |\n|---|---|\n| `src/rateLimit.ts` | new fixed-window limiter |\n| `src/app.ts` | limiter mounted in front of `/forecast` |\n| `tests/rateLimit.test.ts` | 3 tests |\n\n"
      "Over the limit, a client is told when to come back:\n\n```ts\nif (window.count > LIMIT) {\n  // Seconds until this key's window opens again.\n  res.set('Retry-After', String(Math.ceil((window.start + WINDOW_MS - now) / 1000)));\n  return res.status(429).json({ error: 'rate limit exceeded' });\n}\n```\n\n"
      "The windows live in memory, so each instance counts on its own.")
s.user('Nice. Should /current get the same limit?')
s.say("I'd give it a higher one. `/current` is served from the 5 minute cache, and the mobile app polls it on every screen open. Something like 300 a minute keeps the abusive client in check without hurting normal use.\n\nWant me to make the limit a parameter, `rateLimit({ perMinute: 300 })`, and mount it on both?")
finish('ratelimit', s, 6, 'Rate limit the forecast endpoint')
hold(s, [turn('idle')])

# A fork of it.
s = Transcript('code/weather-api', 'feat/rate-limit')
s.user('Let a key burst to 20 requests in one second before the limit applies.')
s.say('A token bucket covers that: it refills one token a second and holds 20, so a quiet key can spend them at once.')
finish('burst', s, 3, 'Allow short bursts per API key')

# Held by the daemon in the middle of a turn, with a workflow and a subagent running.
s = Transcript('code/weather-api', 'release/2.0')
s.user('Audit the release branch before we tag 2.0 tomorrow.')
s.say("I'll fan this out: one reviewer per area, and a second agent that tries to disprove each finding. Meanwhile another agent checks the migration guide against the code.")
run_id = 'wf_7c41e0a2-9d3'
workflow_script = ("export const meta = {\n  name: 'release-audit',\n  description: 'Review the release branch by area, then verify each finding',\n"
                   "  phases: [{ title: 'Review' }, { title: 'Verify' }],\n}\n")
workflow_call = s.tool('Workflow', {'script': workflow_script}, f'Workflow launched in background. Task ID: w{hex_id(8)}\nSummary: Review the release branch by area, then verify each finding\nRun ID: {run_id}')
guide_agent = f'a{hex_id(16)}'
guide_prompt = 'Compare docs/migrating-to-2.0.md with the code and list every step that is wrong or missing.'
agent_call = s.tool('Agent', {'description': 'Check the migration guide', 'subagent_type': 'Explore', 'prompt': guide_prompt}, f'Async agent launched successfully.\nagentId: {guide_agent}')
s.say("Both are running. Meanwhile I'll put the branch under load.")
s.t += 120
s.call('Bash', {'command': 'k6 run bench/forecast.js', 'description': 'Load test the hourly forecast'})
finish('audit', s, 0.4, 'Audit the 2.0 release branch')

# label, phase, state, tools used, seconds, last tool, its summary, result
AGENTS = [
    ('review:correctness', 'Review', 'done', 14, 108, 'Read', 'src/cache/memory.ts', '1 finding: a failed refresh leaves the stale entry in the cache for good'),
    ('review:performance', 'Review', 'done', 19, 125, 'Bash', 'explain the hourly query', '1 finding: the hourly query scans the whole table'),
    ('review:tests', 'Review', 'running', 9, 131, 'Read', 'tests/forecast.test.ts', None),
    ('verify:stale-cache', 'Verify', 'running', 5, 41, 'Bash', 'Reproduce the failed refresh', None),
    ('verify:hourly-scan', 'Verify', 'running', 3, 24, 'Grep', 'CREATE INDEX', None),
]
subagents = os.path.join(project_dir(s), s.id, 'subagents')
run_dir = os.path.join(subagents, 'workflows', run_id)
journal = [{'type': 'launched'}]
progress = [{'type': 'workflow_phase', 'index': 1, 'title': 'Review', 'detail': 'one agent per area'},
            {'type': 'workflow_phase', 'index': 2, 'title': 'Verify', 'detail': 'tries to disprove each finding'}]
for index, (label, phase, agent_state, tools, seconds, last_tool, last_summary, result) in enumerate(AGENTS, 1):
    agent_id = f'a{hex_id(16)}'
    a = Transcript('code/weather-api', 'release/2.0', session_id=s.id, agent=agent_id, model=HAIKU)
    a.user(f'You are {label} of the release audit of weather-api 2.0.')
    a.say("I'll start with the files this area covers.")
    a.save(os.path.join(run_dir, f'agent-{agent_id}.jsonl'), 0.2 if agent_state == 'running' else 1.5)
    write_json(os.path.join(run_dir, f'agent-{agent_id}.meta.json'), {'agentType': 'workflow-subagent', 'description': label, 'workflowPhase': phase, 'model': HAIKU})
    journal.append({'type': 'started', 'key': label, 'agentId': agent_id, 'label': label, 'phase': phase})
    if result is not None:
        journal.append({'type': 'result', 'key': label, 'agentId': agent_id, 'result': result})
    progress.append({'type': 'workflow_agent', 'index': index, 'label': label, 'phaseIndex': 1 if phase == 'Review' else 2, 'phaseTitle': phase,
                     'agentId': agent_id, 'model': HAIKU, 'state': agent_state, 'startedAt': int((now - seconds) * 1000), 'toolCalls': tools,
                     'lastToolName': last_tool, 'lastToolSummary': last_summary,
                     **({'durationMs': seconds * 1000, 'resultPreview': result} if result is not None else {})})
with open(os.path.join(run_dir, 'journal.jsonl'), 'w') as file:
    file.writelines(json.dumps(entry) + '\n' for entry in journal)
a = Transcript('code/weather-api', 'release/2.0', session_id=s.id, agent=guide_agent, model=HAIKU)
a.user(guide_prompt)
a.tool('Read', {'file_path': f'{s.cwd}/docs/migrating-to-2.0.md'}, '# Migrating to 2.0\n\n1. Rename `units=us` to `units=imperial`.\n')
a.save(os.path.join(subagents, f'agent-{guide_agent}.jsonl'), 0.2)
write_json(os.path.join(subagents, f'agent-{guide_agent}.meta.json'), {'agentType': 'Explore', 'description': 'Check the migration guide', 'toolUseId': agent_call, 'model': HAIKU})


def in_demo_home(path):
    return home + path[len(real):]


workflow_task, agent_task = hex_id(9), hex_id(9)
hold(s, [
    turn('running'),
    {'type': 'system', 'subtype': 'task_started', 'task_id': workflow_task, 'tool_use_id': workflow_call, 'description': 'Review the release branch by area, then verify each finding', 'task_type': 'local_workflow', 'workflow_name': 'release-audit'},
    {'type': 'system', 'subtype': 'task_progress', 'task_id': workflow_task, 'tool_use_id': workflow_call, 'description': 'Review the release branch by area, then verify each finding',
     'usage': {'total_tokens': 184000, 'tool_uses': 50, 'duration_ms': 166000}, 'last_tool_name': 'Grep', 'summary': 'Verifying 2 findings', 'workflow_progress': progress},
    {'type': 'system', 'subtype': 'task_started', 'task_id': agent_task, 'tool_use_id': agent_call, 'description': 'Check the migration guide', 'task_type': 'local_agent'},
    {'type': 'system', 'subtype': 'task_progress', 'task_id': agent_task, 'tool_use_id': agent_call, 'description': 'Check the migration guide',
     'usage': {'total_tokens': 41000, 'tool_uses': 12, 'duration_ms': 152000}, 'last_tool_name': 'Read', 'summary': 'Checking step 4 of 7'},
], touch=[in_demo_home(run_dir), in_demo_home(os.path.join(subagents, f'agent-{guide_agent}.jsonl'))], mode='auto', effort='xhigh')

# Held by the daemon, waiting on a question with previews.
s = Transcript('code/pixel-garden', 'seed-shop')
s.user('Add a seed shop where the player spends coins. It opens from the market stall.')
s.tool('Read', {'file_path': f'{s.cwd}/src/economy.ts'}, 'export const prices = { carrot: 5, tulip: 12, pumpkin: 30 };\n')
s.tool('Write', {'file_path': f'{s.cwd}/src/shop.ts', 'content': 'export function buy(player: Player, seed: Seed): void {}\n'}, 'File created successfully')
s.say("Buying works: `buy()` takes the coins, adds the seed to the bag and refuses when either would go wrong. The screen can go two ways on a 320×180 canvas, so that one is yours to pick.")
question = {'questions': [{
    'question': 'How should the seed shop lay out its goods? Both use the `panel` sprite that is already on the sheet.',
    'header': 'Shop layout', 'multiSelect': False,
    'options': [
        {'label': 'Shelf grid (Recommended)', 'description': 'Six seeds at a glance. Details show only for the selected one.',
         'preview': '┌─ SEEDS ─────── 120 coins ─┐\n│ ┌──────┐ ┌──────┐ ┌─────┐ │\n│ │carrot│ │tulip │ │melon│ │\n│ └── 5 ─┘ └─ 12 ─┘ └─ 30 ┘ │\n│ ┌──────┐ ┌──────┐ ┌─────┐ │\n│ │clover│ │ rose │ │  ?  │ │\n│ └── 8 ─┘ └─ 18 ─┘ └─────┘ │\n├───────────────────────────┤\n│ Tulip, 3 days       [BUY] │\n└───────────────────────────┘'},
        {'label': 'List with details', 'description': 'Growth time and price on every row, but only four seeds fit before it scrolls.',
         'preview': '┌─ SEEDS ─────── 120 coins ─┐\n│ > Carrot   2 days       5 │\n│   Tulip    3 days      12 │\n│   Melon    6 days      30 │\n│   Clover   1 day        8 │\n│                         v │\n├───────────────────────────┤\n│ In your bag: 2      [BUY] │\n└───────────────────────────┘'},
    ]}]}
question_call = s.call('AskUserQuestion', question)
finish('shop', s, 2, 'Seed shop at the market stall')
hold(s, [turn('running'), ask('AskUserQuestion', question, question_call), turn('requires_action')])

# Held by the daemon, waiting on a permission.
s = Transcript('code/blog', 'main')
s.user('Help me outline a post about running a tiny home server on an old laptop: what I host, power usage, backups.')
s.say("Here's an outline that moves from *why* to *how* to *what went wrong*:\n\n1. **Why an old laptop**: built-in UPS (the battery), silent, already paid for\n2. **What runs on it**: a photo library, a password manager, this blog\n3. **Power**: idle and peak draw, with a yearly cost table\n4. **Backups**: nightly snapshots, one copy off-site, and a restore you actually tested")
s.user('Good. Write it and publish it.')
s.tool('Write', {'file_path': f'{s.cwd}/posts/laptop-server.md', 'content': '# A server with a built-in battery\n'}, 'File created successfully')
publish = {'command': 'git push origin main', 'description': 'Publish the post'}
publish_call = s.call('Bash', publish)
finish('blog', s, 4, 'Publish the home server post')
hold(s, [turn('running'), ask('Bash', publish, publish_call, [{'type': 'addRules', 'rules': [{'toolName': 'Bash', 'ruleContent': 'git push:*'}], 'behavior': 'allow', 'destination': 'localSettings'}]), turn('requires_action')])

# In the middle of a turn in a terminal: run.sh registers a live process for it.
s = Transcript('code/weather-api', 'feat/redis-cache')
s.user('Move the response cache from the in-memory map to Redis, keep the same TTLs.')
s.tool('Read', {'file_path': f'{s.cwd}/src/cache/memory.ts'}, 'export const cache = new Map<string, { value: unknown; expires: number }>();\n')
s.say("The cache is used in three places. I'll put a small interface in front of it so the routes don't care which store backs it.")
s.tool('Write', {'file_path': f'{s.cwd}/src/cache/redis.ts', 'content': "import { createClient } from 'redis';\n"}, 'File created successfully')
s.call('Bash', {'command': 'docker compose up -d redis && npm test', 'description': 'Start Redis and run the test suite'})
finish('redis', s, 0.3, 'Move response cache to Redis')

# Stored sessions.
s = Transcript('code/pixel-garden', 'main')
s.user('This is the look I want for the watering animation: the can tilts and three droplets fall onto the tile in front of the gardener. Can you add it?', image=True)
s.say("Nice reference. The gardener already has a 4-frame walk cycle in `src/sprites/gardener.ts`, so I'll add the watering as another animation on the same sheet.")
s.tool('Read', {'file_path': f'{s.cwd}/src/sprites/gardener.ts'}, 'export const animations = {\n  walk: { row: 0, frames: 4, fps: 8 },\n};\n')
s.tool('Edit', {'file_path': f'{s.cwd}/src/sprites/gardener.ts', 'old_string': '  walk: { row: 0, frames: 4, fps: 8 },', 'new_string': '  walk: { row: 0, frames: 4, fps: 8 },\n  water: { row: 1, frames: 6, fps: 10, loop: false },'}, 'The file has been updated.')
s.tool('Bash', {'command': 'npm run screenshot -- --scene watering', 'description': 'Render the watering scene'}, 'Saved screenshots/watering.png (480x270)')
s.tool('mcp__claudio__show_image', {'path': f'{s.cwd}/screenshots/watering.png', 'caption': 'Watering, frame 4 of 6'}, [{'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': SHOWN_PNG}}])
s.say("Here's frame 4, with the can fully tilted. The droplets are particles rather than sprite frames, so they land on whatever tile is in front of the gardener:\n\n```ts\nemit(droplet, { from: canSpout(gardener), to: tileAhead(gardener), count: 3, stagger: 80 });\n```\n\nThe tile turns a darker shade of soil for 2 seconds after it's watered.")
finish('water', s, 45, 'Watering can animation')

s = Transcript('code/weather-api', 'main')
s.user('Hourly forecasts for Auckland are shifted by a day around midnight. I think we bucket by UTC date.')
s.tool('Grep', {'pattern': 'toISOString\\(\\)\\.slice\\(0, 10\\)', 'path': 'src'}, 'src/routes/forecast.ts:48:    const day = hour.time.toISOString().slice(0, 10);')
s.say("That's it: line 48 groups hours by their **UTC** date. The fix is to format the date in the location's own time zone.")
finish('tz', s, 60 * 25, 'Fix hourly forecast day boundaries')

s = Transcript('code/pixel-garden', 'save-load')
s.user('save the garden to localStorage every time a plant grows, and load it on start')
s.say("I'll serialize the tile map and the plant timers into one JSON blob under `pixel-garden:save`.")
finish('save', s, 60 * 4, 'Save the garden between visits')

s = Transcript('code/pixel-garden', 'main')
s.user('The gardener walks through fences. Make fence tiles solid.')
s.say("Fences were never marked as solid. I added `fence: { solid: true }` to the tile table in `src/map.ts`.")
finish('fence', s, 60 * 48, 'Make fence tiles solid')

s = Transcript('notes', 'main')
s.user('Turn my notes in reading/ddia-ch5.md into a short summary of the replication strategies, with a comparison table.')
s.say('There are three ways to keep copies of data on several machines: single leader, multi-leader and leaderless.')
finish('ddia', s, 60 * 24 * 3, 'Summarize replication chapter notes')

s = Transcript('code/dotfiles', 'main')
s.user('rust-analyzer in neovim keeps showing inlay hints for every closure, turn them off but keep type hints')
s.say("Closure hints have their own switch in rust-analyzer's settings. Restart the server with `:LspRestart` to pick it up.")
finish('nvim', s, 60 * 24 * 4, 'Disable closure inlay hints in Neovim')

# The daemon's own state. It binds to loopback, and only the watering session has a reply nobody has read.
config_path = os.path.join(real, '.config/claudio/config.json')
with open(config_path) as file:
    config = json.load(file)
write_json(config_path, {**config, 'bind': '127.0.0.1', 'port': 8799})
write_json(os.path.join(state, 'names.json'), names)
write_json(os.path.join(state, 'settings.json'), {'namingModel': 'haiku'})
write_json(os.path.join(state, 'search.json'), {'model': 'haiku'})
write_json(os.path.join(state, 'seen.json'), {'since': int((now - 3 * 3600) * 1000), 'seen': {sessions[key]: int(now * 1000) for key in ('ratelimit', 'burst')}})
write_json(os.path.join(state, 'list-prefs.json'), {'favorites': [sessions['tz']], 'view': 'status', 'filters': {'favorites': False, 'replies': False, 'holder': 'any'}, 'collapsed': [], 'folders': {}})
write_json(os.path.join(state, 'clones.json'), {sessions['burst']: {'sessionId': sessions['ratelimit'], 'at': int((now - 300) * 1000)}})
write_json(os.path.join(state, 'reopen.json'), held)
write_json(os.path.join(demo, 'sessions.json'), sessions)
