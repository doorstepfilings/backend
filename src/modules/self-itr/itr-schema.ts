import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItrForm } from './itr-domain';
import type { Issue } from './itr-domain';
import Ajv from 'ajv-draft-04';
import type { ValidateFunction } from 'ajv';

export interface SchemaNode {
  type?: string;
  title?: string;
  description?: string;
  $ref?: string;
  properties?: Record<string, SchemaNode>;
  definitions?: Record<string, SchemaNode>;
  items?: SchemaNode;
  required?: string[];
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  allOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  additionalProperties?: boolean;
}
export interface OfficialField {
  path: string;
  schedule: string;
  label: string;
  type: string;
  required: boolean;
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  source: string;
  mode: 'entered' | 'calculated' | 'system';
}
export const SCHEMA_FILES: Record<
  ItrForm,
  { file: string; sha256: string; url: string }
> = {
  ITR1: {
    file: 'ITR-1_2026_Main_V1.1.json',
    sha256: '6a0ef9f64065431879dcc724869d8455a640bcf11279d1818eb19f11448ce763',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-06/ITR-1_2026_Main_V1.1.json',
  },
  ITR2: {
    file: 'ITR-2_2026_Main_V1.2.json',
    sha256: '4e34389cb1cb1a0d9261fc6db8594d9bdfaf761f13d4af6b84c1862510e2aeeb',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-08/ITR-2_2026_Main_V1.2.json',
  },
  ITR3: {
    file: 'ITR-3_2026_Main_V1.1.json',
    sha256: '66f4bd705e0e0788fdacb37eb297ace56749d791b84f2f170f4da84236c25e8b',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-3_2026_Main_V1.1.json',
  },
  ITR4: {
    file: 'ITR-4_2026_Main_V1.1.json',
    sha256: '5e9af50083ad92faa684a02ae51693189b43df16b92c1da5a184026fc5cdc2ac',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-4_2026_Main_V1.1.json',
  },
};
const cache = new Map<
  ItrForm,
  { schema: SchemaNode; tree: SchemaNode; fields: OfficialField[] }
>();
const partialValidators = new Map<ItrForm, ValidateFunction>();
export function validateOfficial(
  values: Record<string, unknown>,
  form: ItrForm,
): Issue[] {
  if (!Object.keys(values).length) return [];
  let validate = partialValidators.get(form);
  if (!validate) {
    const source = officialSchema(form).schema;
    const partial = JSON.parse(
      JSON.stringify({
        ...source.definitions?.[form],
        definitions: source.definitions,
      }),
    ) as SchemaNode;
    const relax = (node: SchemaNode) => {
      delete node.required;
      for (const child of Object.values(node.properties || {})) relax(child);
      for (const child of Object.values(node.definitions || {})) relax(child);
      if (node.items) relax(node.items);
      for (const child of [
        ...(node.allOf || []),
        ...(node.anyOf || []),
        ...(node.oneOf || []),
      ])
        relax(child);
    };
    relax(partial);
    const ajv = new Ajv({
      allErrors: true,
      strict: false,
      validateFormats: false,
    });
    validate = ajv.compile(partial);
    partialValidators.set(form, validate);
  }
  if (validate(values)) return [];
  return (validate.errors || []).slice(0, 100).map((error) => ({
    fieldPath: `official${error.instancePath.replaceAll('/', '.')}`,
    severity: 'error',
    message: `Official schedule field ${error.instancePath || 'root'} ${error.message || 'is invalid'}.`,
  }));
}
export function labelFor(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
}
export function officialSchema(form: ItrForm) {
  const hit = cache.get(form);
  if (hit) return hit;
  const source = SCHEMA_FILES[form];
  const schemaPath =
    [
      join(__dirname, 'schemas', source.file),
      join(
        __dirname,
        '..',
        '..',
        'src',
        'modules',
        'self-itr',
        'schemas',
        source.file,
      ),
      join(
        __dirname,
        '..',
        '..',
        '..',
        'src',
        'modules',
        'self-itr',
        'schemas',
        source.file,
      ),
      join(process.cwd(), 'src', 'modules', 'self-itr', 'schemas', source.file),
    ].find((candidate) => existsSync(candidate)) ??
    join(__dirname, 'schemas', source.file);
  const bytes = readFileSync(schemaPath);
  if (createHash('sha256').update(bytes).digest('hex') !== source.sha256)
    throw new Error('Official schema integrity check failed.');
  const schema = JSON.parse(bytes.toString('utf8')) as SchemaNode;
  const resolve = (node: SchemaNode, depth = 0): SchemaNode => {
    if (depth > 35) throw new Error('Schema reference depth exceeded.');
    if (node.$ref) {
      const target = schema.definitions?.[node.$ref.split('/').pop()!];
      if (!target) throw new Error('Unresolved official schema reference.');
      const rest = { ...node };
      delete rest.$ref;
      return resolve({ ...target, ...rest }, depth + 1);
    }
    let result = { ...node };
    if (result.allOf) {
      for (const part of result.allOf)
        result = { ...result, ...resolve(part, depth + 1) };
      delete result.allOf;
    }
    if (result.properties)
      result.properties = Object.fromEntries(
        Object.entries(result.properties).map(([key, value]) => [
          key,
          resolve(value, depth + 1),
        ]),
      );
    if (result.items) result.items = resolve(result.items, depth + 1);
    return result;
  };
  const root = schema.definitions?.[form];
  if (!root) throw new Error('Missing form root.');
  const tree = resolve(root);
  const fields: OfficialField[] = [];
  const walk = (node: SchemaNode, path: string, required: boolean) => {
    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties))
        walk(
          child,
          path ? `${path}.${key}` : key,
          Boolean(node.required?.includes(key)),
        );
      return;
    }
    if (node.items) {
      walk(node.items, `${path}[]`, required);
      return;
    }
    const schedule = path.split('.')[0];
    fields.push({
      path,
      schedule,
      label: labelFor(path.split('.').pop()!),
      type: node.type || 'string',
      required,
      enum: node.enum,
      pattern: node.pattern,
      minimum: node.minimum,
      maximum: node.maximum,
      minLength: node.minLength,
      maxLength: node.maxLength,
      source: source.url,
      mode: /CreationInfo|Form_ITR/.test(schedule)
        ? 'system'
        : /TaxComputation|PartB|TaxPaid/.test(schedule)
          ? 'calculated'
          : 'entered',
    });
  };
  walk(tree, '', false);
  const result = { schema, tree, fields };
  cache.set(form, result);
  return result;
}
