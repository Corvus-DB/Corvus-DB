import { SqlDialect } from "./sqlDialect";

export class EsDialect extends SqlDialect {
    tableTemplate(): string {
        return `// Create index
PUT /[indexName]
{
    "settings": {
        "number_of_shards": 1,
        "number_of_replicas": 1
    }
}`;
    }
}
