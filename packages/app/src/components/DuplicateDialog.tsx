interface Props {
  fileName: string;
  onReplace: () => void;
  onKeep: () => void;
  onCancel: () => void;
}

export function DuplicateDialog({ fileName, onReplace, onKeep, onCancel }: Props) {
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
        <h3>Duplicate ski day</h3>
        <p className="settings-note">
          A session with the same start time as <b>{fileName}</b> already exists.
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-sm" onClick={onReplace}>Replace existing</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onKeep}>Keep both</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>Skip</button>
        </div>
      </div>
    </div>
  );
}
