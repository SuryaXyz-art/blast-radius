import { contract, type xdr } from '@stellar/stellar-sdk';
import type { FunctionShape, InterfaceDiff } from './types.js';

type TypeDef = xdr.ScSpecTypeDef;

/** Readable name for a contract type, such as `Option<Address>` or `BytesN<32>`. */
export function typeName(type: TypeDef): string {
  switch (type.type) {
    case 'scSpecTypeOption': return `Option<${typeName(type.option.valueType)}>`;
    case 'scSpecTypeVec': return `Vec<${typeName(type.vec.elementType)}>`;
    case 'scSpecTypeMap': return `Map<${typeName(type.map.keyType)}, ${typeName(type.map.valueType)}>`;
    case 'scSpecTypeTuple': return `(${type.tuple.valueTypes.map(typeName).join(', ')})`;
    case 'scSpecTypeResult': return `Result<${typeName(type.result.okType)}, ${typeName(type.result.errorType)}>`;
    case 'scSpecTypeBytesN': return `BytesN<${type.bytesN.n}>`;
    case 'scSpecTypeUdt': return type.udt.name.toString();
    default: return type.type.replace('scSpecType', '');
  }
}

/** The public face of a contract, read from its own code. */
export class ContractSpec {
  readonly functions: ReadonlyMap<string, FunctionShape>;
  private readonly spec: contract.Spec;

  constructor(spec: contract.Spec) {
    this.spec = spec;
    this.functions = new Map(
      spec.funcs().map((f) => {
        const name = f.name.toString();
        return [name, {
          name,
          inputs: f.inputs.map((input) => typeName(input.type)),
          output: f.outputs[0] ? typeName(f.outputs[0]) : 'Void',
        }];
      }),
    );
  }

  static fromCode(code: Uint8Array): ContractSpec {
    return new ContractSpec(contract.Spec.fromWasm(code));
  }

  /** Names of the contract's own error numbers. */
  errorNames(): Map<number, string> {
    return new Map(this.spec.errorCases().map((e) => [e.value, e.name.toString()]));
  }

  inputNames(fn: string): string[] {
    return this.spec.getFunc(fn).inputs.map((input) => input.name.toString());
  }

  encode(fn: string, args: Record<string, unknown>): xdr.ScVal[] {
    return this.spec.funcArgsToScVals(fn, args);
  }
}

const signature = (f: FunctionShape) => `(${f.inputs.join(', ')}) -> ${f.output}`;

export function diffInterface(before: ContractSpec, after: ContractSpec, upgradeFn: string): InterfaceDiff {
  // __constructor and other double-underscore functions can not be called from outside.
  const open = (spec: ContractSpec) => [...spec.functions.values()].filter((f) => !f.name.startsWith('__'));
  const diff: InterfaceDiff = { removed: [], changed: [], added: [], canUpgradeAgain: findUpgrade(after, upgradeFn) !== null };
  for (const old of open(before)) {
    const now = after.functions.get(old.name);
    if (!now) diff.removed.push(old.name);
    else if (signature(old) !== signature(now)) {
      diff.changed.push({ name: old.name, before: signature(old), after: signature(now) });
    }
  }
  for (const now of open(after)) if (!before.functions.has(now.name)) diff.added.push(now.name);
  return diff;
}

const isCodeHash = (type: string) => type === 'BytesN<32>' || type === 'Bytes';

/** Finds the function that replaces the code: one code hash, plus optional addresses. */
export function findUpgrade(spec: ContractSpec, preferred?: string): FunctionShape | null {
  if (preferred) {
    const named = spec.functions.get(preferred);
    if (named) return named;
  }
  const fits = [...spec.functions.values()].filter(
    (f) =>
      /upgrade|update_(contract|wasm|code)|set_wasm/i.test(f.name)
      && !/propose|schedule|commit|cancel|queue|apply|pool|token/i.test(f.name)
      && f.inputs.filter(isCodeHash).length === 1
      && f.inputs.every((type) => isCodeHash(type) || type === 'Address'),
  );
  return fits.find((f) => f.name === 'upgrade') ?? fits[0] ?? null;
}
