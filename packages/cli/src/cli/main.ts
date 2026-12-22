import { CliError, ExitCode, UsageError, codeOf, messageOf } from '../domain/errors';
import { Environment } from '../domain/config';
import { RequestTimeout } from '../application/ports';
import { toJson } from '../artifacts/files';
import { parseCommandArgs } from './args';
import { Context, Io, Overrides } from './context';
import { GLOBAL_OPTIONS, commandHelp, groupHelp, overview, usageLine } from './help';
import { GROUPS, findCommand } from './registry';

const isGroup = (word: string): word is keyof typeof GROUPS => word in GROUPS;

const VALUE_GLOBALS = ['--config', '--data-dir'];

/** Global options may stand before the command; move them behind it so that one parser sees everything. */
function splitCommand(argv: readonly string[]): { words: string[]; leading: string[] } {
  let i = 0;
  while (i < argv.length && argv[i].startsWith('-')) i += VALUE_GLOBALS.includes(argv[i]) ? 2 : 1;
  return { leading: argv.slice(0, i), words: argv.slice(i) };
}

export async function main(argv: readonly string[], environment: Environment, io: Io, version: string, overrides: Overrides = {}): Promise<ExitCode> {
  // Whatever stands behind "--" is an argument of the command.
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const json = own.includes('--json');
  try {
    const { words, leading } = splitCommand(argv);
    const wantsHelp = own.includes('--help') || leading.includes('-h') || words[0] === 'help';
    if (wantsHelp) {
      const topic = (words[0] === 'help' ? words.slice(1) : words).filter((w) => !w.startsWith('-'));
      const found = findCommand(topic);
      if (found) io.out(commandHelp(found.command));
      else if (topic.length === 0) io.out(overview());
      else if (isGroup(topic[0])) io.out(groupHelp(topic[0]));
      else throw new UsageError(`Unknown command "${topic.join(' ')}".`);
      return ExitCode.Ok;
    }
    if (own.includes('--version')) {
      io.out(json ? toJson({ version }) : version);
      return ExitCode.Ok;
    }
    if (words.length === 0) {
      parseCommandArgs(leading, GLOBAL_OPTIONS, []);
      io.err(overview());
      return ExitCode.Usage;
    }
    const found = findCommand(words);
    if (!found) {
      const known = isGroup(words[0]);
      throw new UsageError(`Unknown command "${words.filter((w) => !w.startsWith('-')).slice(0, 2).join(' ')}". Run "roon-cli ${known ? `${words[0]} ` : ''}--help".`);
    }
    let args;
    try {
      args = parseCommandArgs([...leading, ...found.rest], { ...found.command.options, ...GLOBAL_OPTIONS }, found.command.positionals);
    } catch (error) {
      throw new UsageError(`${messageOf(error)}\nUsage: ${usageLine(found.command)}`);
    }
    const { config, 'data-dir': dataDir } = args.options;
    const context = new Context(environment, {
      json, config: config === undefined ? undefined : String(config), dataDir: dataDir === undefined ? undefined : String(dataDir),
    }, io, overrides);
    await found.command.run(context, args);
    return context.exitCode;
  } catch (error) {
    // RequestTimeout only comes from requests that change something, so the Core may have acted on it.
    const exitCode = error instanceof CliError ? error.exitCode : error instanceof RequestTimeout ? ExitCode.StateUnknown : ExitCode.Failed;
    if (json) io.out(toJson({ error: { code: codeOf(error), message: messageOf(error) }, exitCode }));
    else io.err(`error: ${messageOf(error)}`);
    return exitCode;
  }
}
