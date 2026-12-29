export type ScmCommitMessageResult = { ok: true; text: string } | { ok: false; error: string };

export const SCM_COMMITMSG_UNWIRED =
	"生成提交信息不可用：宿主未接入 SCM 端口 / Commit-message generation unavailable: host SCM port not wired";

export interface ScmCommitMessageInput {

	cwd: string;
}

export interface ScmCommitMessagePort {

	generateCommitMessage(input: ScmCommitMessageInput): Promise<ScmCommitMessageResult>;
}
