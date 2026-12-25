import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs"
import { join } from "path"

const root = import.meta.dirname, lists = join(root, "out/packages"), line = "=".repeat(80)

/**
 * Writes out/ThirdPartyNotices.txt: NOTICES.txt, then the licences of all npm packages that the builds have read.
 * Each build keeps its own list, so the file is complete after the last one, in any order.
 */
export const notices = build => ({
    name: "notices",
    buildEnd(error) {
        if (error) return
        const found = [...this.getModuleIds()].flatMap(id => /^\0?(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/?]+)/.exec(id)?.[1] ?? [])
        mkdirSync(lists, { recursive: true })
        writeFileSync(join(lists, `${build}.json`), JSON.stringify([...new Set(found)]))
        const all = new Set(readdirSync(lists).flatMap(file => JSON.parse(readFileSync(join(lists, file), "utf8")))), byText = new Map()
        for (const dir of all) {
            if (!existsSync(join(dir, "package.json"))) continue // removed since the other build
            const { title, text } = licenceOf(dir)
            byText.set(text, [...new Set([...byText.get(text) ?? [], title])].sort())
        }
        const parts = [...byText].sort(([, [a]], [, [b]]) => a < b ? -1 : 1).map(([text, titles]) => `${line}\n${titles.join("\n")}\n\n${text}\n`)
        writeFileSync(join(root, "out/ThirdPartyNotices.txt"), `${readFileSync(join(root, "NOTICES.txt"), "utf8")}\n${parts.join("\n")}`)
    },
})

/** A package without any licence fails the build, as it may not be passed on. */
function licenceOf(dir) {
    const { name, version, license, licenses, author, homepage, repository } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    const files = readdirSync(dir).filter(file => /^(licen[cs]e|copying|notice)/i.test(file) && !/\.(js|json|html)$/i.test(file)).sort()
    const readme = readdirSync(dir).find(file => /^readme/i.test(file)), said = () => readme && /^#+ *licen[cs]e:?\s+(\S.*)$/im.exec(readFileSync(join(dir, readme), "utf8"))?.[1]
    const id = [license ?? licenses ?? said() ?? []].flat().map(each => each.type ?? each).join(" OR ")
    if (!files.length && !id) throw new Error(`${name} has no licence: ${dir}`)
    const text = files.map(file => readFileSync(join(dir, file), "utf8").replace(/\r/g, "").trim()).join("\n\n")
    const from = [author?.name ?? author, homepage ?? repository?.url ?? repository].filter(Boolean).join(", ")
    return { title: `${name} ${version}${id && ` (${id})`}`, text: text || `The package has no licence file. It says: ${id}${from && `, by ${from}`}` }
}
