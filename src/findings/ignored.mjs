// PB030 ignored-instruction-file: one finding per folder or file `ignoredInstructions` (src/ignored-instructions.mjs)
// groups. Paths and the ignoring pattern only. Runtime imports: sibling modules only.
import { finding } from './common.mjs';

export function ignoredFindings(core) {
  return (core.ignoredGroups ?? []).map((g) => {
    const why = g.pattern ? ` (${g.pattern})` : '';
    const what = g.count === 1 && g.files[0] === g.path
      ? `${g.path} exists here but git ignores it${why}`
      : g.count === 1
        ? `1 file under ${g.path} exists here but git ignores it${why}`
        : `${g.count} files under ${g.path} exist here but git ignores them${why}`;
    return finding('PB030', {
      file: g.path,
      key: g.path,
      message: `${what}: teammates and CI never get ${g.count === 1 ? 'it' : 'them'}.`,
      evidence: `${g.files.slice(0, 3).join(', ')}${g.count > 3 ? ` and ${g.count - 3} more` : ''}`,
    });
  });
}
