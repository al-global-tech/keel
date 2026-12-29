import { FiFileText } from "react-icons/fi";
import { openFilePreview } from "../file-preview-bridge";
import { useT } from "../i18n";

export interface ToolFileLinkProps {
	path: string;
	label?: string;

	lineStart?: number;
	lineEnd?: number;
	className?: string;
	showIcon?: boolean;
}

export function ToolFileLink({ path, label, lineStart, lineEnd, className, showIcon = true }: ToolFileLinkProps) {
	const t = useT();
	if (!path) return null;
	const name = path.split(/[\\/]/).pop() || path;
	const visible = label ?? name;
	const title = `${t("diffOpenFile")} · ${path}`;
	return (
		<button
			type="button"
			className={className ? `tool-file-link ${className}` : "tool-file-link"}
			title={title}
			aria-label={`${t("diffOpenFile")}: ${visible}`}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				openFilePreview({
					path,
					name,
					...(lineStart !== undefined ? { lineStart, lineEnd: lineEnd ?? lineStart } : {}),
				});
			}}
		>
			{showIcon && <FiFileText className="tool-file-link-icon" aria-hidden="true" />}
			<span className="tool-file-link-label">{visible}</span>
		</button>
	);
}
