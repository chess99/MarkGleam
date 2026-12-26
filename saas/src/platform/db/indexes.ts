import { getTableConfig } from 'drizzle-orm/sqlite-core'
import * as schema from './schema.sqlite.ts'

// 基于表定义核对列顺序、唯一性、是否为部分索引。额外的业务索引和表达式索引独立管理。
const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'"
const expected = Object.values(schema).flatMap(table => {
  const {name, indexes} = getTableConfig(table)
  return indexes.map(({config}) => {
    const fields = config.columns.map(c => {
      if (!('name' in c)) throw Error('仅支持具名列索引')
      return c.name
    })
    return '(' + [quote(name), quote(config.name), quote(fields.join(',')), Number(config.unique), Number(!!config.where)].join(',') + ')'
  })
}).join(',')

const sqliteIndexes = `SELECT t.name AS tbl, i.name AS idx, i."unique" AS uq, i.partial AS part,
    (SELECT group_concat(name, ',') FROM (SELECT name FROM pragma_index_info(i.name) ORDER BY seqno)) AS cols
  FROM (SELECT DISTINCT tbl AS name FROM expected) t JOIN pragma_index_list(t.name) i WHERE i.origin='c'`

const pgIndexes = `SELECT t.relname AS tbl, i.relname AS idx, x.indisunique::int AS uq, (x.indpred IS NOT NULL)::int AS part,
    (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
     FROM unnest(x.indkey) WITH ORDINALITY k(num,ord)
     JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num WHERE k.ord <= x.indnkeyatts) AS cols
  FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
  JOIN pg_namespace n ON n.oid=t.relnamespace
  WHERE n.nspname=current_schema() AND x.indisvalid AND x.indexprs IS NULL`

export function indexDrift(pg: boolean) {
  return `WITH expected(tbl,idx,cols,uq,part) AS (VALUES ${expected}), actual AS (${pg ? pgIndexes : sqliteIndexes})
    SELECT e.tbl, e.idx FROM expected e LEFT JOIN actual a ON e.tbl=a.tbl AND e.idx=a.idx
    WHERE a.idx IS NULL OR a.uq<>e.uq OR a.part<>e.part OR a.cols IS NULL OR a.cols<>e.cols`
}
