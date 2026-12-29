import { ProjectPicker } from "./ProjectPicker";
import { appSend, useAppField } from "../app-globals";

interface ProjectPickerHostProps {
	open: boolean;

	pathCompletions?: { name: string; path: string; type: "dir" | "file" }[];
	onClose: () => void;

	onSelectDirectory?: (path: string, name?: string) => void;

	onCreateProject?: ((path: string, name?: string) => void) | null;

	mode?: "folder" | "project";
}

export function ProjectPickerHost({
	open,
	pathCompletions,
	onClose,
	onSelectDirectory,
	onCreateProject,
	mode,
}: ProjectPickerHostProps) {
	const cwd = useAppField("cwd");
	const workspaceRoots = useAppField("workspaceRoots");
	if (!open) return null;
	return (
		<ProjectPicker
			open
			currentCwd={cwd}
			pathCompletions={pathCompletions}
			workspaceRoots={workspaceRoots}
			mode={mode}
			onClose={onClose}
			onSelectDirectory={(path, name) =>
				onSelectDirectory
					? onSelectDirectory(path, name)
					: appSend({ type: "set_cwd", path, ...(name ? { name } : {}) })
			}
			onCreateProject={
				onCreateProject === null
					? undefined
					: (path, name) =>
							onCreateProject
								? onCreateProject(path, name)
								: appSend({ type: "make_dir", path, setAsCwd: true, ...(name ? { name } : {}) })
			}
		/>
	);
}
