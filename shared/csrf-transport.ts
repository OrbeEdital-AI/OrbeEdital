/** Marks an HTTP rejection sent before any tRPC procedure can run. */
export const CSRF_REJECTION_HEADER = "x-orbe-csrf";
export const CSRF_REJECTION_VALUE = "rejected";
export const CSRF_REJECTION_MESSAGE = "Validação de segurança expirada. Recarregue a página.";
export const csrfRejectionEnvelope = {
  error: {
    json: {
      message: CSRF_REJECTION_MESSAGE,
      code: -32003,
      data: { code: "FORBIDDEN", httpStatus: 403 },
    },
  },
};
