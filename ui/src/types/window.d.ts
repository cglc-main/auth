declare global {
  interface Window {
    [trigger: `ory${string}`]: (() => void) | undefined
  }
}

export {}
