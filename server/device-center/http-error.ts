export class HttpError extends Error {
	constructor(
		public status: number,
		message: string,
		public code?: string,
	) {
		super(message);
	}
}

export function fail(status: number, message: string, code?: string): never {
	throw new HttpError(status, message, code);
}
