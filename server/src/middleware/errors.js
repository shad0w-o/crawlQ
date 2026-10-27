export class HttpError extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

export function notFound(req, res) {
    res.status(404).json({ error: 'not found' })
}

// Express 5 forwards rejected promises from async handlers here.
// Errors thrown with a status (HttpError, body-parser) are shown to the user; anything else is a bug and stays hidden.
export function errorHandler(err, req, res, next) {
    if (!err.status) console.error(err)
    res.status(err.status || 500).json({ error: err.status ? err.message : 'internal server error' })
}
