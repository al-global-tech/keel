export interface FileSearchResult {
	path: string;
	name: string;
	type: "file" | "dir";
}
export interface FileEntry {
	name: string;
	path: string;
	type: "file" | "dir";
	kind?: "image" | "video" | "audio" | "pdf" | "text" | "none";
}

export interface PptxSlideImagePayload {
	media: string;
	name?: string;
	descr?: string;
}

export interface PptxSlidePayload {
	index: number;
	title: string;
	subtitle?: string;
	paragraphs: string[];
	tables?: string[][][];
	images?: PptxSlideImagePayload[];
	notes?: string;
	bg?: string;
}

export interface ScmFileEntry {
	path: string;
	x: string;
	y: string;
}

export interface ScmBranchEntry {
	name: string;
	current: boolean;
	remote?: string | boolean;
}

export interface ScmCommitEntry {
	hash: string;
	shortHash: string;
	author: string;
	date: string;
	subject: string;
	decorations: string;
	graph: string;
}
