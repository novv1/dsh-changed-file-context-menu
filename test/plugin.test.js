import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

class FakeElement {
  constructor(tag, { attrs = {}, text = '', rect = {} } = {}) {
    this.tag = tag
    this.attrs = attrs
    this.textContent = text
    this.children = []
    this.parent = null
    this.rect = { left: 0, top: 0, right: 0, bottom: 0, ...rect }
    this.focusCalls = []
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parent = this
      this.children.push(node)
    }
    return this
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null
  }

  contains(node) {
    for (let current = node; current !== null && current !== undefined; current = current.parent) {
      if (current === this) return true
    }
    return false
  }

  matches(selector) {
    if (selector === '[data-changed-files]') return Object.hasOwn(this.attrs, 'data-changed-files')
    if (selector === '[data-conversation-session]') return Object.hasOwn(this.attrs, 'data-conversation-session')
    if (selector === 'button[aria-describedby]') return this.tag === 'button' && typeof this.attrs['aria-describedby'] === 'string'
    throw new Error(`unsupported test selector: ${selector}`)
  }

  closest(selector) {
    for (let current = this; current !== null; current = current.parent) {
      if (current.matches(selector)) return current
    }
    return null
  }

  focus(options) {
    this.focusCalls.push(JSON.parse(JSON.stringify(options)))
  }

  getBoundingClientRect() {
    return { ...this.rect }
  }
}

class FakeDocument {
  constructor() {
    this.listeners = []
    this.byId = new Map()
  }

  addEventListener(type, listener, capture = false) {
    this.listeners.push({ type, listener, capture })
  }

  removeEventListener(type, listener, capture = false) {
    const index = this.listeners.findIndex(entry => entry.type === type && entry.listener === listener && entry.capture === capture)
    if (index >= 0) this.listeners.splice(index, 1)
  }

  getElementById(id) {
    return this.byId.get(id) ?? null
  }

  dispatch(type, event) {
    for (const entry of [...this.listeners]) {
      if (entry.type !== type || !entry.capture) continue
      entry.listener(event)
      if (event.propagationStopped) break
    }
    if (event.propagationStopped) return
    for (const entry of [...this.listeners]) {
      if (entry.type === type && !entry.capture) entry.listener(event)
    }
  }
}

function loadPlugin() {
  const document = new FakeDocument()
  let loaded
  const window = {
    __ModuleLoader__: {
      load(module) { loaded = module },
    },
  }
  vm.runInNewContext(clientSource, { window, document, console })
  assert.ok(loaded, 'client module should register with the loader')
  const plugin = loaded.factory()
  const openCalls = []
  const disposers = []
  const effects = []
  const contextMenus = {
    open(target, point) {
      // Normalize VM-realm objects so strict deep comparisons see plain host objects.
      openCalls.push({ target: JSON.parse(JSON.stringify(target)), point: JSON.parse(JSON.stringify(point)) })
    },
  }
  const ctx = {
    contextMenus,
    effect(setup, label) {
      const dispose = setup()
      effects.push(label)
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  plugin.apply(ctx)
  return {
    module: loaded,
    plugin,
    document,
    openCalls,
    disposers,
    effects,
    dispose() { for (const disposer of disposers.splice(0)) disposer() },
  }
}

function buttonWithPath(document, card, { id, path, description, rect = { left: 12, top: 20, bottom: 80 } }) {
  const button = new FakeElement('button', {
    attrs: { type: 'button', 'aria-describedby': description ?? id },
    rect,
  })
  const child = new FakeElement('span')
  button.append(child)
  const hidden = new FakeElement('span', { attrs: { id, hidden: '' }, text: path })
  document.byId.set(id, hidden)
  card.append(button, hidden)
  return { button, child, hidden }
}

function singleFixture(pathText = 'C:\\work\\第一窗口实施 Prompt.md') {
  const document = new FakeDocument()
  const host = new FakeElement('div', { attrs: { 'data-conversation-session': 'session-single' } })
  const card = new FakeElement('div', { attrs: { 'data-changed-files': '', 'data-single': 'true' } })
  host.append(card)
  const trigger = buttonWithPath(document, card, { id: 'single-path', path: `  ${pathText}  ` })
  return { document, host, card, ...trigger, pathText }
}

function multiFixture() {
  const document = new FakeDocument()
  const host = new FakeElement('div', { attrs: { 'data-conversation-session': 'session-multi' } })
  const card = new FakeElement('div', { attrs: { 'data-changed-files': '' } })
  host.append(card)
  const header = new FakeElement('button', { attrs: { type: 'button', 'aria-label': 'view all' } })
  card.append(header)
  const list = new FakeElement('ul')
  card.append(list)
  const firstLi = new FakeElement('li')
  const secondLi = new FakeElement('li')
  list.append(firstLi, secondLi)
  const first = buttonWithPath(document, firstLi, { id: 'row-1', path: 'C:\\work\\src\\one.js' })
  const second = buttonWithPath(document, secondLi, { id: 'row-2', path: 'D:\\other\\two.ts', description: 'missing-id row-2' })
  const toggle = new FakeElement('button', { attrs: { type: 'button', 'aria-expanded': 'false' } })
  card.append(toggle)
  return { document, host, card, header, first, second, toggle }
}

function pointerEvent(target, overrides = {}) {
  return {
    type: 'contextmenu',
    target,
    clientX: 120,
    clientY: 240,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.propagationStopped = true },
    ...overrides,
  }
}

function keyEvent(target, key, overrides = {}) {
  return pointerEvent(target, {
    type: 'keydown',
    key,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    ...overrides,
  })
}

test('manifest, bundle patch, locale metadata, and icon are consistent', () => {
  assert.equal(manifest.name, 'dsh-changed-file-context-menu')
  assert.equal(manifest.private, true)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.3')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.deepEqual(manifest.dsh.client, {
    platform: 'web',
    immediately: true,
    inject: ['@deepseek-ai/dsh-client-ui-context-menu'],
  })
  for (const [key, relative] of Object.entries(manifest.exports)) {
    if (!relative.includes('*')) assert.ok(fs.existsSync(path.join(root, relative)), `${key} export should exist`)
  }
  const patch = fs.readFileSync(path.join(root, manifest.dsh.bundle.patch), 'utf8')
  assert.match(patch, /id: changed-file-context-menu/)
  assert.match(patch, /name: dsh-changed-file-context-menu/)
  for (const language of ['en', 'zh']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, 'locale', `${language}.json`), 'utf8'))
    assert.ok(messages.meta.title.length > 0)
    assert.ok(messages.meta.description.length > 0)
  }
  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<script|<style|<text|<foreignObject|<image|on[a-z]+=/i)
})

test('the client registers its own id, injects contextMenus, and owns two capture listeners', () => {
  const loaded = loadPlugin()
  assert.equal(loaded.module.id, manifest.name)
  assert.deepEqual(Array.from(loaded.plugin.inject), ['contextMenus'])
  assert.deepEqual(loaded.document.listeners.map(({ type, capture }) => [type, capture]), [
    ['contextmenu', true],
    ['keydown', true],
  ])
  assert.equal(loaded.effects.length, 1)
  loaded.dispose()
  assert.equal(loaded.document.listeners.length, 0)
})

test('right-click on the single-file capsule opens the shared file menu with its session and full path', () => {
  const loaded = loadPlugin()
  const fixture = singleFixture()
  loaded.document.byId = fixture.document.byId
  const event = pointerEvent(fixture.child)
  loaded.document.dispatch('contextmenu', event)
  assert.equal(event.defaultPrevented, true)
  assert.equal(event.propagationStopped, true)
  assert.deepEqual(loaded.openCalls, [{
    target: { kind: 'file', value: { sessionId: 'session-single', path: fixture.pathText } },
    point: { x: 120, y: 240 },
  }])
  assert.deepEqual(fixture.button.focusCalls, [{ preventScroll: true }])
})

test('a zero-coordinate contextmenu event anchors below the trigger like the built-in gesture', () => {
  const loaded = loadPlugin()
  const fixture = singleFixture()
  loaded.document.byId = fixture.document.byId
  const event = pointerEvent(fixture.button, { clientX: 0, clientY: 0 })
  loaded.document.dispatch('contextmenu', event)
  assert.deepEqual(loaded.openCalls[0].point, { x: 12, y: 80 })
})

test('multi-file rows each open their own file; header, fold toggle, and unrelated targets keep native behavior', () => {
  const loaded = loadPlugin()
  const fixture = multiFixture()
  loaded.document.byId = fixture.document.byId
  const firstEvent = pointerEvent(fixture.first.child, { clientX: 10, clientY: 20 })
  loaded.document.dispatch('contextmenu', firstEvent)
  const secondEvent = pointerEvent(fixture.second.button, { clientX: 30, clientY: 40 })
  loaded.document.dispatch('contextmenu', secondEvent)
  assert.deepEqual(loaded.openCalls.map(call => call.target), [
    { kind: 'file', value: { sessionId: 'session-multi', path: 'C:\\work\\src\\one.js' } },
    { kind: 'file', value: { sessionId: 'session-multi', path: 'D:\\other\\two.ts' } },
  ])
  assert.deepEqual(loaded.openCalls.map(call => call.point), [{ x: 10, y: 20 }, { x: 30, y: 40 }])
  for (const target of [fixture.header, fixture.toggle, fixture.card, new FakeElement('span')]) {
    const event = pointerEvent(target)
    loaded.document.dispatch('contextmenu', event)
    assert.equal(event.defaultPrevented, false)
    assert.equal(event.propagationStopped, undefined)
  }
  assert.equal(loaded.openCalls.length, 2)
})

test('delivered-file cards outside the changed-files marker are not intercepted', () => {
  const loaded = loadPlugin()
  const delivered = new FakeElement('div', { attrs: { 'data-presented-file': '' } })
  const event = pointerEvent(delivered)
  loaded.document.dispatch('contextmenu', event)
  assert.equal(event.defaultPrevented, false)
  assert.equal(loaded.openCalls.length, 0)
})

test('missing path, foreign description node, missing session, and already-handled events are left alone', () => {
  const loaded = loadPlugin()
  const { document, host, card, button } = singleFixture()
  loaded.document.byId = document.byId
  document.byId.delete('single-path')
  const noPath = pointerEvent(button)
  loaded.document.dispatch('contextmenu', noPath)
  assert.equal(noPath.defaultPrevented, false)

  const outside = new FakeElement('span', { attrs: { id: 'outside-path' }, text: 'C:\\outside.txt' })
  const outsideButton = new FakeElement('button', { attrs: { 'aria-describedby': 'outside-path' } })
  card.append(outsideButton)
  document.byId.set('outside-path', outside)
  const foreign = pointerEvent(outsideButton)
  loaded.document.dispatch('contextmenu', foreign)
  assert.equal(foreign.defaultPrevented, false)

  const live = new FakeElement('span', { attrs: { id: 'single-path' }, text: 'C:\\live.txt' })
  document.byId.set('single-path', live)
  host.attrs = {}
  const noSession = pointerEvent(button)
  loaded.document.dispatch('contextmenu', noSession)
  assert.equal(noSession.defaultPrevented, false)

  host.attrs = { 'data-conversation-session': 'session-single' }
  const claimed = pointerEvent(button, { defaultPrevented: true })
  loaded.document.dispatch('contextmenu', claimed)
  assert.equal(claimed.propagationStopped, undefined)
  assert.equal(loaded.openCalls.length, 0)
})

test('keyboard ContextMenu and Shift+F10 open at the trigger lower edge', () => {
  const loaded = loadPlugin()
  const fixture = singleFixture()
  loaded.document.byId = fixture.document.byId
  for (const [key, overrides] of [['ContextMenu', {}], ['F10', { shiftKey: true }]]) {
    const event = keyEvent(fixture.button, key, overrides)
    loaded.document.dispatch('keydown', event)
    assert.equal(event.defaultPrevented, true)
    assert.equal(event.propagationStopped, true)
    assert.deepEqual(loaded.openCalls.at(-1), {
      target: { kind: 'file', value: { sessionId: 'session-single', path: fixture.pathText } },
      point: { x: 12, y: 80 },
    })
  }
  assert.equal(loaded.openCalls.length, 2)
  assert.equal(fixture.button.focusCalls.length, 2)
})

test('keyboard gesture filters repeated, composing, modified, wrong-key, and non-trigger events', () => {
  const loaded = loadPlugin()
  const fixture = singleFixture()
  loaded.document.byId = fixture.document.byId
  const ignored = [
    keyEvent(fixture.button, 'F10'),
    keyEvent(fixture.button, 'ContextMenu', { ctrlKey: true }),
    keyEvent(fixture.button, 'ContextMenu', { altKey: true }),
    keyEvent(fixture.button, 'ContextMenu', { metaKey: true }),
    keyEvent(fixture.button, 'ContextMenu', { repeat: true }),
    keyEvent(fixture.button, 'ContextMenu', { isComposing: true }),
    keyEvent(fixture.button, 'ContextMenu', { defaultPrevented: true }),
    keyEvent(fixture.card, 'ContextMenu'),
    keyEvent(fixture.host, 'F10', { shiftKey: true }),
  ]
  for (const event of ignored) {
    loaded.document.dispatch('keydown', event)
    assert.equal(event.propagationStopped, undefined)
    if (!event.defaultPrevented) assert.equal(event.defaultPrevented, false)
  }
  assert.equal(loaded.openCalls.length, 0)
})

test('disposal removes both gesture listeners and stops opening menus', () => {
  const loaded = loadPlugin()
  const fixture = singleFixture()
  loaded.document.byId = fixture.document.byId
  loaded.dispose()
  assert.equal(loaded.document.listeners.length, 0)
  const event = pointerEvent(fixture.button)
  loaded.document.dispatch('contextmenu', event)
  assert.equal(event.defaultPrevented, false)
  assert.equal(loaded.openCalls.length, 0)
})
