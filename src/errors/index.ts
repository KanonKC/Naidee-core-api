class TError extends Error {
    status: number
    error_code: string
    /** Extra fields for the client to act on. Must be JSON-safe. */
    details?: Record<string, unknown>
    constructor({ message, status, error_code = "0", details }: { message: string, status: number, error_code?: string, details?: Record<string, unknown> }) {
        super(message)
        this.status = status
        this.error_code = error_code
        this.details = details
    }

    toJSON() {
        return {
            message: this.message,
            status: this.status,
            error_code: this.error_code,
            ...(this.details ? { details: this.details } : {})
        }
    }
}

class ForbiddenError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Forbidden", status: 403 })
    }
}

class NotFoundError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Not Found", status: 404 })
    }
}

class BadRequestError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Bad Request", status: 400 })
    }
}

class InternalServerError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Internal Server Error", status: 500 })
    }
}

class UnauthorizedError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Unauthorized", status: 401 })
    }
}

class BadGatewayError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Bad Gateway", status: 502 })
    }
}

class ConflictError extends TError {
    constructor(message?: string, details?: Record<string, unknown>) {
        super({ message: message ?? "Conflict", status: 409, details })
    }
}

class TooManyRequestsError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Too Many Requests", status: 429 })
    }
}

class UnprocessableEntityError extends TError {
    constructor(message?: string) {
        super({ message: message ?? "Unprocessable Entity", status: 422 })
    }
}

export { TooManyRequestsError, ConflictError, UnprocessableEntityError, TError, ForbiddenError, NotFoundError, BadRequestError, InternalServerError, UnauthorizedError, BadGatewayError }
