/** Let long parent paths shrink before the selected folder or collection. */
export function FolderPath({ label }: { label: string }) {
  if (!label.includes("/"))
    return (
      <span className="truncate" title={label}>
        {label}
      </span>
    )
  return (
    <span className="flex min-w-0" title={label}>
      <span className="truncate font-normal">
        {label.slice(0, label.lastIndexOf("/"))}
      </span>
      <span className="max-w-[80%] shrink-0 truncate">
        {label.slice(label.lastIndexOf("/"))}
      </span>
    </span>
  )
}
