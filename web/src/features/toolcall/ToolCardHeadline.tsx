import type { ToolHeadline } from "../../tool-args";
import type { ToolFileTarget } from "../../tool-file-preview";
import { ToolFileLink } from "../../components/ToolFileLink";

export function ToolCardHeadline({
	headline,
	target,
}: {
	headline: ToolHeadline | null;
	target: ToolFileTarget | null;
}) {
	if (!headline) return null;
	if (!target) {
		return (
			<span className={headline.className} title={headline.title ?? headline.text}>
				{headline.prefix}
				{headline.text}
			</span>
		);
	}
	return (
		<ToolFileLink
			className={headline.className}
			path={target.path}
			label={`${headline.prefix ?? ""}${headline.text}`}
			{...(target.lineStart !== undefined ? { lineStart: target.lineStart, lineEnd: target.lineEnd } : {})}
			showIcon={false}
		/>
	);
}
