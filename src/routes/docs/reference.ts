// Turns docs/openapi.yaml into what the /docs page shows. It runs when the app is built, so the page needs neither a
// parser nor anything from another server.
import SimpleMarkdown from '@khanacademy/simple-markdown';
import { parse } from 'yaml';

/** Everything called html is markup made here, from a file of this repository. */
export interface Field {
  name: string;
  /** where a parameter goes: path, query or header */
  place?: string;
  type: string;
  required: boolean;
  html: string;
  fields: Field[];
}
export interface Operation {
  id: string;
  method: string;
  path: string;
  title: string;
  access: string;
  html: string;
  parameters: Field[];
  body?: { type: string; html: string; fields: Field[] };
  answers: { status: string; type: string; html: string; fields: Field[] }[];
  /** the request as a curl command, and an answer when all goes well */
  request?: string;
  answer?: string;
}
export interface Reference {
  title: string;
  html: string;
  chapters: { id: string; title: string; html: string }[];
  tags: { id: string; title: string; html: string; operations: Operation[] }[];
  schemas: { id: string; type: string; html: string; fields: Field[]; sample?: string }[];
}

// plain node, which builds the page, reads the default export of this package differently than vite does
const { markdownToHtml } = (SimpleMarkdown as any).default ?? SimpleMarkdown;

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function reference(source: string): Reference {
  const spec = parse(source);
  const schemas = spec.components.schemas;

  const deref = (node: any): any => {
    while (node?.$ref)
      node = node.$ref
        .slice(2)
        .split('/')
        .reduce((o: any, key: string) => o[key], spec);
    return node ?? {};
  };

  const operations: any[] = Object.entries<any>(spec.paths).flatMap(([path, item]) =>
    METHODS.filter((m) => item[m]).map((m) => ({
      ...item[m],
      path,
      method: m.toUpperCase(),
      servers: item.servers,
      parameters: [...(item.parameters ?? []), ...(item[m].parameters ?? [])].map(deref),
    })),
  );
  const [lead, ...chapters] = spec.info.description.split(/^## /m);

  // names in the text that have a place on this page become links to it
  const places = new Map<string, string>(
    operations.map((o) => [`${o.method} ${o.path}`, o.operationId]),
  );
  for (const name of Object.keys(schemas)) places.set(name, name);
  const titles = new Map<string, string>(
    [...spec.info.description.matchAll(/^##+ (.+)$/gm)].map(([, title]) => [title, slug(title)]),
  );
  const markup = (text?: string) =>
    ((text ? markdownToHtml(text) : '') as string)
      .replace(/<code>([^<]+)<\/code>/g, (code, name) => {
        const id = places.get(name.replace(' /v1/', ' /'));
        return id ? `<a href="#${id}">${code}</a>` : code;
      })
      .replace(/<strong>([^<]+)<\/strong>/g, (strong, title) =>
        titles.has(title) ? `<a href="#${titles.get(title)}">${title}</a>` : strong,
      )
      .replace(/<h3>([^<]+)</g, (_, title) => `<h3 id="${slug(title)}">${title}<`)
      .replace(/<a href="http/g, '<a target="_blank" rel="noopener noreferrer" href="http')
      .replace(/<table>[^]*?<\/table>/g, '<div class="wide">$&</div>');

  function typeOf(node: any): string {
    if (node.$ref) {
      const name = node.$ref.split('/').pop();
      return `<a href="#${name}">${name}</a>`;
    }
    const options = node.oneOf ?? node.anyOf;
    if (options) return options.map(typeOf).join(' or ');
    if ('const' in node) return `<code>${escaped(JSON.stringify(node.const))}</code>`;
    if (node.allOf)
      return node.allOf
        .filter((part: any) => part.$ref)
        .map(typeOf)
        .join(' and ');
    const formats: Record<string, string> = {
      byte: 'base64',
      'date-time': 'time',
      uri: 'URL',
      binary: 'file',
    };
    return [node.type ?? 'any value']
      .flat()
      .map((type: string) => {
        if (type === 'array') return `list of ${node.items ? typeOf(node.items) : 'any values'}`;
        if (type === 'object' && typeof node.additionalProperties === 'object')
          return `object with values of ${typeOf(node.additionalProperties)}`;
        return formats[node.format] ?? type;
      })
      .join(' or ');
  }

  /** What a value has to be like, apart from its type. */
  function limits(node: any): string {
    const range = (low: number | undefined, high: number | undefined, what: string) =>
      low === undefined && high === undefined
        ? []
        : [
            high === undefined
              ? `at least ${low}${what}`
              : `${low === undefined ? 'at most' : `${low} to`} ${high}${what}`,
          ];
    return [
      ...(node.enum ? [`one of ${node.enum.map((v: unknown) => `\`${v}\``).join(', ')}`] : []),
      ...range(node.minimum, node.maximum, ''),
      ...range(node.minLength, node.maxLength, ' characters'),
      ...(node.maxItems === 0 || node.maxProperties === 0
        ? ['always empty']
        : range(node.minItems, node.maxItems, ' items')),
      ...('default' in node ? [`\`${node.default}\` when left out`] : []),
    ].join(', ');
  }

  function field(name: string, node: any, required: boolean): Field {
    const inner = node.items ?? node;
    const rules = limits(node);
    return {
      name,
      type: typeOf(node),
      required,
      html: markup(
        [node.description, rules && `${rules[0].toUpperCase()}${rules.slice(1)}.`]
          .filter(Boolean)
          .join(' '),
      ),
      fields: inner.$ref ? [] : fields(inner),
    };
  }

  function fields(node: any): Field[] {
    const own = [node, ...(node.allOf ?? []).filter((part: any) => !part.$ref)];
    return own.flatMap((part) =>
      Object.entries<any>(part.properties ?? {}).map(([name, value]) =>
        field(name, value, (part.required ?? []).includes(name)),
      ),
    );
  }

  /** A value that fits a schema, made of its examples. */
  function sample(node: any): any {
    const s = deref(node);
    if (s.examples) return s.examples[0];
    if ('const' in s) return s.const;
    if (s.enum) return s.enum[0];
    const options = s.oneOf ?? s.anyOf;
    if (options) return sample(options[0]);
    const type = [s.type ?? 'object'].flat()[0];
    if (type === 'array') return s.maxItems === 0 ? [] : [sample(s.items)];
    if (type === 'object') {
      const all: Record<string, any> = {};
      const parts = (node: any): any[] => [...(node.allOf ?? []).map(deref).flatMap(parts), node];
      for (const part of parts(s))
        // a later part can say more about a field of an earlier one
        for (const [name, value] of Object.entries<any>(part.properties ?? {}))
          if (value.examples || (part.required ?? [name]).includes(name) || name in all)
            all[name] = sample(value);
      return all;
    }
    // an empty text would be no time, for one
    if ([s.type].flat().includes('null')) return null;
    return { boolean: false, integer: s.minimum ?? 0, number: 0 }[type as string] ?? '';
  }

  const json = (node: any) => {
    const media = deref(node).content?.['application/json'];
    return media && JSON.stringify(media.example ?? sample(media.schema), null, 2);
  };

  function request(o: any): string | undefined {
    if (o.responses['101']) return undefined; // a WebSocket
    const wanted = (place: string): [string, string][] =>
      o.parameters
        .filter((p: any) => p.in === place && p.required)
        .map((p: any) => [
          p.name,
          p.example ?? Object.values<any>(p.examples ?? {})[0]?.value ?? sample(p.schema),
        ]);
    const query = wanted('query')
      .map(([name, value]) => `${name}=${value}`)
      .join('&');
    const address = wanted('path').reduce(
      (path, [name, value]) => path.replace(`{${name}}`, value),
      o.path + (query && `?${query}`),
    );
    const header = (name: string, value: string) => `-H "${name}: ${value}"`;
    const content = deref(o.requestBody).content ?? {};
    const body = content['application/json']?.example;
    return [
      `curl "${o.servers ? '${DELTA%/v1}' : '$DELTA'}${address}"`,
      ...(o.method === 'GET' || (o.method === 'POST' && o.requestBody) ? [] : [`-X ${o.method}`]),
      ...(needsToken(o) ? [header('Authorization', 'Bearer $TOKEN')] : []),
      ...wanted('header').map(([name, value]) => header(name, value)),
      ...(body
        ? [
            header('Content-Type', 'application/json'),
            `-d '${JSON.stringify(body, null, 2).replace(/'/g, `'\\''`)}'`,
          ]
        : []),
      ...(content['multipart/form-data'] ? ['-F "file=@image.jpg"'] : []),
    ].join(' \\\n  ');
  }

  const needsToken = (o: any) => (o.security ?? spec.security).some((s: any) => s.bearerAuth);
  const access = (o: any) =>
    !needsToken(o)
      ? 'No access token'
      : (o.security ?? spec.security).length > 1
        ? 'Access token optional'
        : 'Access token';

  const operation = (o: any): Operation => {
    const body = deref(o.requestBody);
    const wanted = Object.values<any>(body.content ?? {})[0]?.schema;
    return {
      id: o.operationId,
      method: o.method,
      path: o.path,
      title: o.summary,
      access: access(o),
      html: markup(o.description),
      parameters: o.parameters.map((p: any) => ({
        ...field(p.name, { ...p.schema, description: p.description }, !!p.required),
        place: p.in,
      })),
      body: wanted && {
        type: typeOf(wanted),
        html: markup(wanted.description),
        fields: fields(deref(wanted)),
      },
      answers: Object.entries<any>(o.responses).map(([status, node]) => {
        const schema = deref(node).content?.['application/json']?.schema;
        const good = status < '300' && schema;
        return {
          status,
          type: good ? typeOf(schema) : '',
          html: markup(node.description ?? deref(node).description),
          fields: good ? fields(schema) : [],
        };
      }),
      request: request(o),
      answer: json(Object.entries<any>(o.responses).find(([status]) => status < '300')?.[1]),
    };
  };

  return {
    title: spec.info.title,
    html: markup(lead),
    chapters: chapters.map((chapter: string) => {
      const [title] = chapter.split('\n', 1);
      return { id: slug(title), title, html: markup(chapter.slice(title.length)) };
    }),
    tags: spec['x-tagGroups']
      .flatMap((group: any) => group.tags)
      .map((title: string) => ({
        id: slug(title),
        title,
        html: markup(spec.tags.find((t: any) => t.name === title)?.description),
        operations: operations.filter((o) => o.tags[0] === title).map(operation),
      })),
    schemas: Object.entries<any>(schemas)
      .map(([name, node]) => ({
        id: name,
        type: node.properties || node.allOf ? '' : typeOf(node),
        html:
          markup([node.description, limits(node)].filter(Boolean).join(' ')) +
          (node.allOf ? `<p>It has everything in ${typeOf(node)}, and:</p>` : ''),
        fields: fields(node),
        sample: node.properties || node.allOf ? JSON.stringify(sample(node), null, 2) : undefined,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}
