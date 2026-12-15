import { toast as sonnerToast } from "vue-sonner"

export const ERROR_TOAST_DURATION = 20_000

// Keep the library's other toast behavior; all admin errors share this duration.
export const toast = Object.assign(
  (...args: Parameters<typeof sonnerToast>) => sonnerToast(...args),
  sonnerToast,
  {
    error: (...[message, options]: Parameters<typeof sonnerToast.error>) => sonnerToast.error(message, {
      ...options,
      duration: ERROR_TOAST_DURATION,
      closeButton: true,
    }),
  },
)
