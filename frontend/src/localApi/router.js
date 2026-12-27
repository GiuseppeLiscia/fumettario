// Piccolo instradatore per le chiamate /api dell'interfaccia, risolte sul telefono invece che dal server.
export class HttpError extends Error {
  constructor(status, detail) {
    super(detail)
    this.status = status
    this.detail = detail
  }
}

export function createRouter() {
  const routes = []
  return {
    add(method, pattern, handler) {
      const names = []
      const source = pattern.replace(/:(\w+)/g, (_, name) => {
        names.push(name)
        return '([^/]+)'
      })
      routes.push({ method, regex: new RegExp(`^${source}$`), names, handler })
    },
    match(method, path) {
      for (const route of routes) {
        if (route.method !== method) continue
        const m = route.regex.exec(path)
        if (m) return { handler: route.handler, params: Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) }
      }
      return null
    },
  }
}
