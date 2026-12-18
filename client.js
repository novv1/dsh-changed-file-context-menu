/**
 * Browser half: give the conversation changed-files capsule (the single-file
 * "Edited …" card and each row of its multi-file list) the same shared file
 * context menu that delivered file cards already use.
 *
 * The changed-files card exposes no menu trigger props, so this plugin delegates
 * pointer and keyboard menu gestures from the document. It reads the full path
 * the card already renders for assistive descriptions and the session id from
 * the surrounding conversation region, then opens DSH's `file` target menu.
 * Existing file-action providers supply the localized actions, including
 * "Copy file path", without this plugin adding its own menu UI.
 */
window.__ModuleLoader__.load({
  id: 'dsh-changed-file-context-menu',
  factory() {
    const CARD_SELECTOR = '[data-changed-files]'
    const SESSION_SELECTOR = '[data-conversation-session]'
    const TRIGGER_SELECTOR = 'button[aria-describedby]'

    /** Return an event target that can traverse ancestors, or null for text/other targets. */
    function elementOf(target) {
      return target !== null && typeof target === 'object' && typeof target.closest === 'function' ? target : null
    }

    /** Read the full path from the hidden element referenced by the trigger's aria-describedby. */
    function pathFor(button, card) {
      const describedBy = button.getAttribute('aria-describedby')
      if (typeof describedBy !== 'string' || describedBy.trim() === '') return undefined
      for (const id of describedBy.trim().split(/\s+/)) {
        const node = document.getElementById(id)
        if (node === null || !card.contains(node)) continue
        const path = node.textContent?.trim()
        if (path) return path
      }
      return undefined
    }

    /** Resolve a DOM target to a changed-file trigger, its session, and its absolute path. */
    function resolveTrigger(target) {
      const origin = elementOf(target)
      if (origin === null) return undefined
      const card = origin.closest(CARD_SELECTOR)
      if (card === null) return undefined
      const button = origin.closest(TRIGGER_SELECTOR)
      if (button === null || !card.contains(button)) return undefined
      const path = pathFor(button, card)
      if (path === undefined) return undefined
      const host = card.closest(SESSION_SELECTOR)
      const sessionId = host?.getAttribute('data-conversation-session')?.trim()
      if (!sessionId) return undefined
      return { button, sessionId, path }
    }

    /** Keyboard and zero-coordinate context gestures anchor to the trigger's lower edge. */
    function lowerEdge(button) {
      const rect = button.getBoundingClientRect()
      return { x: rect.left, y: rect.bottom }
    }

    return {
      inject: ['contextMenus'],
      apply(ctx) {
        const open = (event, trigger, point) => {
          if (event.defaultPrevented) return
          event.preventDefault()
          event.stopPropagation()
          trigger.button.focus({ preventScroll: true })
          ctx.contextMenus.open({
            kind: 'file',
            value: { sessionId: trigger.sessionId, path: trigger.path },
          }, point)
        }

        const onContextMenu = (event) => {
          if (event.defaultPrevented) return
          const trigger = resolveTrigger(event.target)
          if (trigger === undefined) return
          const point = event.clientX === 0 && event.clientY === 0
            ? lowerEdge(trigger.button)
            : { x: event.clientX, y: event.clientY }
          open(event, trigger, point)
        }

        const onKeyDown = (event) => {
          if (event.defaultPrevented || event.repeat || event.isComposing
            || event.ctrlKey || event.altKey || event.metaKey) return
          if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return
          const trigger = resolveTrigger(event.target)
          if (trigger === undefined) return
          open(event, trigger, lowerEdge(trigger.button))
        }

        ctx.effect(() => {
          // Capture runs before the shared menu's bubble listener closes on a bare contextmenu event.
          document.addEventListener('contextmenu', onContextMenu, true)
          document.addEventListener('keydown', onKeyDown, true)
          return () => {
            document.removeEventListener('contextmenu', onContextMenu, true)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, 'changed-file context menu: gesture listeners')
      },
    }
  },
})
