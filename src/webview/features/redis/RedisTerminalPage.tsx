import { useEffect, useRef, useState } from "react";
import "./redis.css";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { execute } from "./slice";

const COMMANDS = ("del exists expire get getset incr decr keys mget mset persist ping rename scan set setex setnx strlen ttl type hdel hget hgetall hkeys hlen hmget hset hvals " +
    "lindex linsert llen lpop lpush lrange lrem lset ltrim rpop rpush sadd scard sdiff sinter sismember smembers spop srem sunion zadd zcard zcount zincrby zrange zrangebyscore zrank zrem zscore " +
    "xadd xlen xrange info dbsize config client slowlog select").toUpperCase().split(" ");

export default function RedisTerminalPage() {
    const dispatch = useAppDispatch();
    const { lines, history } = useAppSelector(state => state.redis);
    const [text, setText] = useState("");
    /** Steps back in the history. */
    const [back, setBack] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => { input.current?.scrollIntoView(); }, [lines]);
    const recall = (steps: number) => {
        const next = Math.max(0, Math.min(history.length, back + steps));
        setBack(next);
        setText(next ? history[history.length - next] : "");
    };
    return (
        <main className="redis-terminal" onClick={() => { if (!getSelection()?.toString()) input.current?.focus(); }}>
            {lines.map(({ kind, text: line }, i) => <pre key={i} className={kind}>{line}</pre>)}
            <form onSubmit={event => { event.preventDefault(); dispatch(execute(text.trim())); setText(""); setBack(0); }}>
                <span aria-hidden>&gt;</span>
                <input ref={input} autoFocus aria-label="Command" list="redis-commands" value={text} spellCheck={false} autoComplete="off" onChange={event => setText(event.target.value)}
                    onKeyDown={event => {
                        if (event.key == "ArrowUp" && (!text || back)) recall(1);
                        else if (event.key == "ArrowDown" && back) recall(-1);
                        else return;
                        event.preventDefault();
                    }} />
                {/* offered while the command itself is typed, not its arguments */}
                <datalist id="redis-commands">{text && !text.includes(" ") && COMMANDS.filter(command => command.startsWith(text.toUpperCase())).map(command => <option key={command} value={command} />)}</datalist>
            </form>
        </main>
    );
}
