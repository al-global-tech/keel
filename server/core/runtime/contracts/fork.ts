import type { SessionFile } from "./ids.js";

export interface ForkEvidencePort {

	copy(source: SessionFile, destination: SessionFile): Promise<void>;

	remove?(sessionFile: SessionFile): Promise<void> | void;
}
