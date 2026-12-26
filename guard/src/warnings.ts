import type { FileChange } from './github.js';
import { GUARD_PATH } from './workflow.js';

const OUTSIDE_CODE = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|\.npmrc|\.gitmodules|Cargo\.(toml|lock)|requirements[^/]*\.txt|pyproject\.toml|go\.(mod|sum)|Gemfile(\.lock)?)$/;

/** What deserves a second look. The board has no screen, and a press can't be taken back. */
export function warnings(files: FileChange[]): string[] {
  const paths = files.flatMap((file) => (file.oldPath ? [file.path, file.oldPath] : [file.path]));
  const checks: [boolean, string][] = [
    [paths.includes(GUARD_PATH), 'It changes the guard itself.'],
    [paths.some((path) => path.startsWith('.github/') && path !== GUARD_PATH), "It changes what GitHub's computers do."],
    [paths.some((path) => OUTSIDE_CODE.test(path)), 'It changes which outside code the project uses.'],
    [paths.some((path) => /(^|\/)\.gitattributes$/.test(path)), 'It changes which files GitHub hides from readers.'],
    [files.some((file) => file.unreadable), "It has files that GitHub can't show as text."],
    [files.length >= 300, 'It changes more files than GitHub lists.'],
  ];
  return checks.filter(([found]) => found).map(([, text]) => text);
}
