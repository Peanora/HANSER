// Both -testFilter and TestRunnerApi.groupNames take regular expressions.
// Accept only literal C# identifiers, with optional namespace and nested types.
export function validProbeNames(filter) {
  return typeof filter === 'string' && filter.length <= 200
    && filter.split(';').every(name=>/^[A-Za-z_]\w*(?:[.+][A-Za-z_]\w*)*$/u.test(name));
}

export function probePatterns(filter) {
  if (!validProbeNames(filter)) throw Error('请提供测试类或方法名');
  return filter.split(';').map(name => {
    const escaped=name.replace(/[.+]/gu,'\\$&');
    return '(?:^|\\.)'+escaped+'(?:\\.\\w+)?(?:\\(|$)';
  });
}

export function checkProbeCoverage(result,filter) {
  if (!result.ok || !result.passedCases) return result;
  const matches=probePatterns(filter).map(pattern=>new RegExp(pattern,'u'));
  const cases=result.passedCases;
  if (cases.length === result.total && matches.every(pattern=>cases.some(id=>pattern.test(id)))
    && cases.every(id=>matches.some(pattern=>pattern.test(id)))) return result;
  return {...result,ok:false,error:'Unity 返回的通过用例与请求的测试类或方法不一致。'};
}
